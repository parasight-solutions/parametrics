import { fetchMultiDailyMetricsTimeSeries } from "../integrations/google.js";
import { ensureAccessToken, getGoogleIntegrationById } from "../integrations/google.store.js";
import { disconnectedError, googleWorkFence } from "./googleConnection.js";
import { getGoogleSelection } from "./googleSelection.js";
import { locationCalendarDate, requireLocationTimezone } from "./locationTimezone.js";
import { requireUserLocationAccess } from "./ownership.js";

const DAY_MS = 86_400_000;
const DEFAULT_METRICS = [
  "WEBSITE_CLICKS", "CALL_CLICKS", "DIRECTIONS_REQUESTS",
  "BUSINESS_IMPRESSIONS_SEARCH", "BUSINESS_IMPRESSIONS_MAPS",
];
const ALIASES = {
  DIRECTIONS_REQUESTS: ["BUSINESS_DIRECTION_REQUESTS"],
  BUSINESS_IMPRESSIONS_SEARCH: ["BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", "BUSINESS_IMPRESSIONS_MOBILE_SEARCH"],
  BUSINESS_IMPRESSIONS_MAPS: ["BUSINESS_IMPRESSIONS_DESKTOP_MAPS", "BUSINESS_IMPRESSIONS_MOBILE_MAPS"],
};
const ALLOWED = new Set([
  "WEBSITE_CLICKS", "CALL_CLICKS", ...Object.values(ALIASES).flat(),
  "BUSINESS_CONVERSATIONS", "BUSINESS_BOOKINGS", "BUSINESS_FOOD_ORDERS", "BUSINESS_FOOD_MENU_CLICKS",
]);

export const badPerformanceRequest = (message) => Object.assign(new Error(message), { status: 400, code: "bad_request" });
const dateKey = (date) => date.toISOString().slice(0, 10);
const period = (start, end) => ({ start: dateKey(start), end: dateKey(end), days: (end - start) / DAY_MS + 1 });
const recentPeriod = (end, days) => period(new Date(end.getTime() - (days - 1) * DAY_MS), end);

function parseDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && dateKey(parsed) === value ? parsed : null;
}

function validateDates(start, end, { format, order, length }) {
  if (!start || !end) throw badPerformanceRequest(format);
  if (end < start) throw badPerformanceRequest(order);
  if (end - start >= 366 * DAY_MS) throw badPerformanceRequest(length);
}

export function dashboardPeriod({ startDate, endDate, days }, now, timezone = "UTC") {
  const today = locationCalendarDate(now, timezone);
  if (!startDate || !endDate) {
    const duration = Math.min(Math.max(Number(days || 30), 1), 366);
    // Dashboard historically drops an incomplete explicit pair and uses its days fallback.
    const start = new Date(today.getTime() - (duration - 1) * DAY_MS);
    return { start: dateKey(start), end: dateKey(today), days: Math.floor((today - start) / DAY_MS) + 1 };
  }
  let start = parseDate(String(startDate).trim());
  let end = parseDate(String(endDate).trim());
  validateDates(start, end, {
    format: "startDate/endDate must be YYYY-MM-DD", order: "endDate must be >= startDate",
    length: "range too large (max 366 days)",
  });
  if (end > today) end = today;
  if (start > end) start = end;
  return period(start, end);
}

export function comparisonLocationId(query) {
  const { locationId, location_id: alias } = query;
  if ([locationId, alias].some((id) => id !== undefined && (typeof id !== "string" || !id.trim()))) {
    throw badPerformanceRequest("locationId must be a single non-empty value");
  }
  if (locationId !== undefined && alias !== undefined && locationId.trim() !== alias.trim()) {
    throw badPerformanceRequest("locationId and location_id must match");
  }
  const id = (locationId ?? alias)?.trim();
  if (!id || id.length > 200) throw badPerformanceRequest("A valid locationId is required");
  return id;
}

export function comparisonParameters(query, now, timezone = "UTC") {
  const id = comparisonLocationId(query);
  const { metrics } = query;
  const today = locationCalendarDate(now, timezone);
  const readPeriod = (name) => {
    const startKey = `${name}StartDate`;
    const endKey = `${name}EndDate`;
    if (query[startKey] === undefined && query[endKey] === undefined) return null;
    const start = parseDate(query[startKey]);
    const end = parseDate(query[endKey]);
    validateDates(start, end, {
      format: `${startKey} and ${endKey} must both be calendar dates in YYYY-MM-DD format`,
      order: `${endKey} must be on or after ${startKey}`,
      length: `The ${name} range must be at most 366 days`,
    });
    if (end > today) throw badPerformanceRequest(`${endKey} cannot be after today in ${timezone}`);
    return period(start, end);
  };
  if (metrics !== undefined && (typeof metrics !== "string" || !metrics.split(",").every((key) => key.trim()))) {
    throw badPerformanceRequest("metrics must be a comma-separated list of supported metrics");
  }
  return {
    locationId: id, first: readPeriod("first") ?? recentPeriod(today, 30),
    second: readPeriod("second"), metricPlan: performanceMetrics(metrics),
  };
}

export function performanceMetrics(input) {
  const requested = input ? String(input).split(",") : DEFAULT_METRICS;
  const groups = requested.map((key) => key.trim().toUpperCase()).filter(Boolean).map((key) => {
    const metrics = Object.hasOwn(ALIASES, key) ? ALIASES[key] : [key];
    if (metrics.some((metric) => !ALLOWED.has(metric))) throw badPerformanceRequest(`Invalid metric: ${key}`);
    return { key, metrics };
  });
  return { groups, expanded: [...new Set(groups.flatMap(({ metrics }) => metrics))] };
}

export function aggregatePerformance(raw, groups) {
  const byMetric = new Map();
  for (const series of raw?.multiDailyMetricTimeSeries || []) {
    for (const { dailyMetric, timeSeries } of series?.dailyMetricTimeSeries || []) {
      if (!dailyMetric) continue;
      if (!byMetric.has(dailyMetric)) byMetric.set(dailyMetric, new Map());
      const bucket = byMetric.get(dailyMetric);
      for (const { date, value } of timeSeries?.datedValues || []) {
        if (!date?.year || !date.month || !date.day) continue;
        const key = `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
        const count = Number(value || 0);
        if (Number.isFinite(count)) bucket.set(key, (bucket.get(key) || 0) + count);
      }
    }
  }
  return groups.map(({ key, metrics }) => {
    const sums = new Map();
    for (const metric of metrics) {
      for (const [date, count] of byMetric.get(metric) || []) {
        sums.set(date, (sums.get(date) || 0) + count);
      }
    }
    const points = [...sums].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, value }));
    return { metric: key, total: points.reduce((total, { value }) => total + value, 0), points };
  });
}

async function requestGoogle(work) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TypeError && error.cause) {
      throw Object.assign(new Error("Google network request failed"), { code: "google_network_error" });
    }
    throw error;
  }
}

function googleDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  return { year, month, day };
}

export async function openPerformanceSeries({ userId, locationId, comparison = false }, {
  requireLocation = requireUserLocationAccess, readSelection = getGoogleSelection,
  createFence = googleWorkFence, getIntegration = getGoogleIntegrationById,
  readTimezone = requireLocationTimezone,
  ensureToken = ensureAccessToken, fetchSeries = fetchMultiDailyMetricsTimeSeries,
  makeTimeoutSignal = () => AbortSignal.timeout(15_000),
} = {}) {
  const location = await requireLocation(userId, locationId, {
    provider: "google", requireProviderBinding: true, requireCanonicalSelection: true,
  });
  const timezone = await readTimezone(location);
  const selection = comparison ? await readSelection(userId) : null;
  if (comparison && (!Number.isSafeInteger(selection?.version) || selection.version < 1)) throw disconnectedError();
  const fence = createFence(location, comparison ? { selectionVersion: selection.version } : undefined);
  if (comparison) await fence.check();
  const integration = await getIntegration(userId, location.integration_id);
  if (!integration) {
    if (comparison) throw disconnectedError();
    throw new Error("no_integration");
  }
  let accessToken;
  const assertTimezone = async () => {
    if (await readTimezone(location) !== timezone) {
      throw Object.assign(new Error("The location timezone changed. Reload and try again."), { status: 409, code: "location_timezone_changed" });
    }
  };
  return {
    timezone,
    location: { id: location.id, title: comparison ? (location.title ?? null) : location.title, provider: location.provider },
    async fetchRange(range, { groups, expanded }) {
      await fence.check();
      if (!accessToken) {
        const token = await requestGoogle(() => ensureToken(integration, comparison ? { signal: makeTimeoutSignal() } : undefined));
        accessToken = token?.access_token || token?.accessToken || token;
        if (typeof accessToken !== "string" || !accessToken) throw new Error("missing_access_token");
        await fence.check();
      }
      await assertTimezone();
      const raw = await requestGoogle(() => fetchSeries(location.provider_location_name, accessToken, {
        dailyMetrics: expanded, startDate: googleDate(range.start), endDate: googleDate(range.end),
        ...(comparison && { signal: makeTimeoutSignal() }),
      }));
      const metrics = aggregatePerformance(raw, groups);
      if (comparison) await fence.check();
      await assertTimezone();
      return { ...range, metrics };
    },
  };
}
