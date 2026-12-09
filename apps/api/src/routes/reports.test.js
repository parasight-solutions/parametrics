import assert from "node:assert/strict";
import test from "node:test";

import { getPerformanceSeries } from "./integrations.google.extras.js";
import { getPerformanceComparison } from "./reports.js";
import { googleWorkFence } from "../services/googleConnection.js";
import { requireUserLocationAccess } from "../services/ownership.js";

const location = {
  id: "fixture-location", user_id: "owner", provider: "google", title: "Fixture Business",
  integration_id: "fixture-integration", provider_account_name: "accounts/10", provider_location_name: "locations/20",
};
const metrics = [
  "WEBSITE_CLICKS", "CALL_CLICKS", "DIRECTIONS_REQUESTS",
  "BUSINESS_IMPRESSIONS_SEARCH", "BUSINESS_IMPRESSIONS_MAPS",
];
const expanded = [
  "WEBSITE_CLICKS", "CALL_CLICKS", "BUSINESS_DIRECTION_REQUESTS",
  "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
  "BUSINESS_IMPRESSIONS_DESKTOP_MAPS", "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
];
const now = () => new Date("2024-03-01T00:15:00Z");
const start = { year: 2024, month: 2, day: 1 };
const leapDay = { year: 2024, month: 2, day: 29 };
const rawSeries = (...series) => ({
  multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: series.map(([dailyMetric, ...datedValues]) => ({
    dailyMetric, timeSeries: { datedValues: datedValues.map(([date, value]) => ({ date, value })) },
  })) }],
});
const performance = rawSeries(
  ["WEBSITE_CLICKS", [leapDay, "4"], [start, "1"], [start, "2"]],
  ["CALL_CLICKS", [start, "1"]],
  ["BUSINESS_DIRECTION_REQUESTS", [start, "3"]],
  ["BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", [leapDay, "8"]],
  ["BUSINESS_IMPRESSIONS_MOBILE_SEARCH", [leapDay, "12"]],
  ["BUSINESS_IMPRESSIONS_DESKTOP_MAPS", [start, "2"]],
  ["BUSINESS_IMPRESSIONS_MOBILE_MAPS", [start, "3"]],
);

function fixture(overrides = {}) {
  const state = {
    location: { ...location },
    integration: { id: location.integration_id, user_id: "owner", provider: "google", provider_subject: "fixture-subject", active: true },
    selection: {
      user_id: "owner", integration_id: location.integration_id, provider_account_name: location.provider_account_name,
      provider_subject: "fixture-subject", version: 1, validated_at: now(),
    },
    reads: [],
    fetches: [],
  };
  function collection(name) {
    state.reads.push(name);
    const key = { locations: "location", integrations: "integration", google_user_preferences: "selection" }[name];
    assert.ok(key, `unexpected collection ${name}`);
    return {
      findOne: async (filter) => {
        const row = state[key];
        return row && Object.entries(filter).every(([field, value]) => {
          const actual = row[field];
          if (value === null) return actual == null;
          if (typeof value !== "object") return actual === value;
          if ("$ne" in value) return actual !== value.$ne && (value.$ne !== null || actual !== undefined);
          if ("$in" in value) return value.$in.includes(actual ?? null);
          if ("$nin" in value) return !value.$nin.includes(actual);
          assert.fail("unexpected query operator");
        }) ? { ...row } : null;
      },
    };
  }
  const dependencies = {
    now,
    readTimezone: async () => "UTC",
    requireLocation: (userId, id, options) => requireUserLocationAccess(userId, id, {
      ...options, locationsCollection: collection("locations"), integrationsCollection: collection("integrations"),
      preferencesCollection: collection("google_user_preferences"),
    }),
    readSelection: (user_id) => collection("google_user_preferences").findOne({ user_id }),
    createFence: (row, options) => googleWorkFence(row, { ...options, collection }),
    getIntegration: (user_id, id) => collection("integrations").findOne({ user_id, id, active: { $ne: false } }),
    ensureToken: async () => "mock-access-token",
    fetchSeries: async (resource, token, options) => {
      assert.equal(resource, location.provider_location_name);
      assert.equal(token, "mock-access-token");
      state.fetches.push(options);
      return options.startDate.month === 1
        ? rawSeries(["WEBSITE_CLICKS", [options.startDate, "13"]]) : performance;
    },
    ...overrides,
  };
  return { state, dependencies };
}

async function call(handler, query, dependencies, userId = "owner") {
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  await handler({ query, user: { user_id: userId } }, res, dependencies);
  return res.body;
}

const twoRanges = {
  locationId: location.id, firstStartDate: "2024-02-01", firstEndDate: "2024-03-01",
  secondStartDate: "2024-01-10", secondEndDate: "2024-01-11",
};

test("one default UTC range crosses leap day and month boundaries and fetches once", async (t) => {
  const { state, dependencies } = fixture();
  const result = await call(getPerformanceComparison, { locationId: location.id }, dependencies);
  assert.deepEqual(Object.keys(result), ["statusCode", "data", "message", "success"]);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.data.location, { id: location.id, provider: "google", title: location.title });
  const { firstRange, secondRange, expanded_metrics_used } = result.data;
  assert.deepEqual({ ...firstRange, metrics: undefined }, { start: "2024-02-01", end: "2024-03-01", days: 30, metrics: undefined });
  assert.equal(secondRange, null);
  assert.deepEqual(firstRange.metrics.map(({ metric }) => metric), metrics);
  assert.deepEqual(firstRange.metrics.map(({ total }) => total), [7, 1, 3, 20, 5]);
  assert.deepEqual(firstRange.metrics[0].points, [{ date: "2024-02-01", value: 3 }, { date: "2024-02-29", value: 4 }]);
  assert.deepEqual(expanded_metrics_used, expanded);
  assert.equal(state.fetches.length, 1);
  assert.equal(state.fetches[0].signal instanceof AbortSignal, true);
  assert.deepEqual(new Set(state.reads), new Set(["locations", "integrations", "google_user_preferences"]));
  t.diagnostic(JSON.stringify(result));
});

test("two ranges fetch independent dates with the same metric plan and match Dashboard", async (t) => {
  const { state, dependencies } = fixture();
  const result = await call(getPerformanceComparison, { ...twoRanges, metrics: "WEBSITE_CLICKS,BUSINESS_IMPRESSIONS_SEARCH" }, dependencies);
  assert.equal(result.statusCode, 200);
  assert.equal(state.fetches.length, 2);
  assert.deepEqual(state.fetches.map(({ startDate }) => startDate.month), [2, 1]);
  assert.deepEqual(state.fetches[0].dailyMetrics, state.fetches[1].dailyMetrics);
  assert.deepEqual(result.data.secondRange, {
    start: "2024-01-10", end: "2024-01-11", days: 2, metrics: [
      { metric: "WEBSITE_CLICKS", total: 13, points: [{ date: "2024-01-10", value: 13 }] },
      { metric: "BUSINESS_IMPRESSIONS_SEARCH", total: 0, points: [] },
    ],
  });
  const dashboard = await call(getPerformanceSeries, {
    locationId: location.id, startDate: twoRanges.firstStartDate, endDate: twoRanges.firstEndDate,
    metrics: "WEBSITE_CLICKS,BUSINESS_IMPRESSIONS_SEARCH",
  }, dependencies);
  assert.deepEqual(Object.keys(dashboard.data), ["location", "range", "metrics", "expanded_metrics_used"]);
  assert.deepEqual({ ...dashboard.data.range, metrics: dashboard.data.metrics }, result.data.firstRange);
  t.diagnostic(JSON.stringify(result));
});

test("valid empty upstream results stay sparse, and 366 days and identical ranges are accepted", async () => {
  const { dependencies } = fixture({ fetchSeries: async () => ({}) });
  const range = { from: "2023-03-02", to: "2024-03-01" };
  const result = await call(getPerformanceComparison, {
    location_id: location.id, firstStartDate: range.from, firstEndDate: range.to,
    secondStartDate: range.from, secondEndDate: range.to,
  }, dependencies);
  assert.equal(result.statusCode, 200);
  assert.equal(result.data.firstRange.days, 366);
  assert.deepEqual(result.data.firstRange, result.data.secondRange);
  assert.deepEqual(result.data.firstRange.metrics, metrics.map((metric) => ({ metric, total: 0, points: [] })));
});

test("invalid dates, pairs, ranges, metrics and location ids fail before provider work", async () => {
  const { state, dependencies } = fixture();
  for (const query of [
    {}, { locationId: [location.id] }, { locationId: location.id, location_id: "other" },
    { locationId: location.id, firstStartDate: "2024-02-01" },
    { locationId: location.id, secondEndDate: "2024-02-01" },
    { ...twoRanges, secondStartDate: "2023-02-29" }, { ...twoRanges, firstStartDate: "2024-02-30" },
    { ...twoRanges, firstStartDate: " 2024-02-01" }, { ...twoRanges, secondEndDate: "2024-01-09" },
    { ...twoRanges, firstStartDate: "2023-03-01" }, { ...twoRanges, firstEndDate: "2024-03-02" },
    { ...twoRanges, secondEndDate: "2024-03-02" }, { ...twoRanges, metrics: "not_a_metric" },
  ]) {
    const result = await call(getPerformanceComparison, query, dependencies);
    assert.equal(result.statusCode, 400);
    assert.equal(result.errors[0].code, "bad_request");
  }
  assert.equal(state.fetches.length, 0);
});

test("wrong user, disabled or suspended location, unusable integration and invalid selection fail closed", async () => {
  for (const [modify, user, code] of [
    [() => {}, "foreign-user", "not_found"],
    [({ location }) => { location.active = false; }, "owner", "location_disabled"],
    [({ location }) => { location.google_suspension = { reason: "google_disconnected" }; }, "owner", "google_disconnected"],
    [({ integration }) => { integration.active = false; }, "owner", "invalid_provider_binding"],
    [({ integration }) => { integration.connection_status = "disconnected"; }, "owner", "google_disconnected"],
    [({ selection }) => { selection.validated_at = null; }, "owner", "canonical_google_selection_mismatch"],
  ]) {
    const { state, dependencies } = fixture();
    modify(state);
    const result = await call(getPerformanceComparison, twoRanges, dependencies, user);
    assert.equal(result.errors[0].code, code);
    assert.equal(result.statusCode, code === "not_found" ? 404 : 409);
    assert.equal(state.fetches.length, 0);
    assert.equal("data" in result, false);
  }
});

test("disconnect after first fetch and selection changes after second fetch discard the complete comparison", async () => {
  for (const invalidation of [1, 2]) {
    const { state, dependencies } = fixture();
    let requests = 0;
    dependencies.fetchSeries = async () => {
      requests++;
      if (requests === invalidation) {
        if (invalidation === 1) {
          state.integration.connection_epoch = 1;
          state.location.google_connection_epoch = 1;
        } else {
          state.selection.version = 3;
        }
      }
      return performance;
    };
    const result = await call(getPerformanceComparison, twoRanges, dependencies);
    assert.equal(result.statusCode, 409);
    assert.equal(result.errors[0].code, "google_disconnected");
    assert.equal("data" in result, false);
    assert.equal(requests, invalidation);
  }
});

test("Dashboard and Reports use the authorized location's date across a DST and UTC midnight boundary", async () => {
  const at = () => new Date("2026-03-09T02:00:00Z");
  const { dependencies, state } = fixture({ now: at, readTimezone: async () => "America/New_York" });
  const query = { locationId: location.id };
  const dashboard = await call(getPerformanceSeries, query, dependencies);
  const report = await call(getPerformanceComparison, query, dependencies);
  assert.deepEqual(dashboard.data.range, { start: "2026-02-07", end: "2026-03-08", days: 30 });
  assert.deepEqual(report.data.firstRange, { ...dashboard.data.range, metrics: dashboard.data.metrics });
  assert.deepEqual(state.fetches.map(({ endDate }) => endDate), [
    { year: 2026, month: 3, day: 8 }, { year: 2026, month: 3, day: 8 },
  ]);
  const invalid = await call(getPerformanceComparison, {
    ...query, firstStartDate: "2026-03-08", firstEndDate: "2026-03-09",
  }, dependencies);
  assert.equal(invalid.statusCode, 400);
  assert.equal(state.fetches.length, 2);
});

test("the comparison fails without a profile timezone or if the timezone changes after fetching", async () => {
  const missing = fixture({ readTimezone: async () => {
    throw Object.assign(new Error("Set a valid timezone in the Location AI Profile."), { code: "timezone_configuration_required", status: 409 });
  } });
  assert.equal((await call(getPerformanceComparison, twoRanges, missing.dependencies)).errors[0].code, "timezone_configuration_required");
  assert.equal(missing.state.fetches.length, 0);

  let timezone = "Asia/Dubai";
  let calls = 0;
  const changing = fixture({
    readTimezone: async () => timezone,
    fetchSeries: async () => { calls++; timezone = "Asia/Kathmandu"; return performance; },
  });
  const result = await call(getPerformanceComparison, twoRanges, changing.dependencies);
  assert.equal(result.errors[0].code, "location_timezone_changed");
  assert.equal(calls, 1);
  assert.equal("data" in result, false);
});

test("provider failure on either range returns a safe envelope with no partial data", async (t) => {
  for (const [failedRange, error, status, code] of [
    [1, { status: 429 }, 429, "google_rate_limited"],
    [2, { name: "TimeoutError" }, 504, "google_timeout"],
    [2, { status: 503 }, 502, "google_performance_failed"],
    [1, { status: 403 }, 409, "reauth_required"],
  ]) {
    let calls = 0;
    const { dependencies } = fixture({
      fetchSeries: async () => {
        if (++calls === failedRange) throw { ...error, body: { token: "private-fixture", detail: "upstream payload" } };
        return performance;
      },
    });
    const result = await call(getPerformanceComparison, twoRanges, dependencies);
    assert.equal(result.statusCode, status);
    assert.equal(result.errors[0].code, code);
    assert.equal(calls, failedRange);
    assert.equal(result.success, false);
    assert.equal("data" in result, false);
    assert.doesNotMatch(JSON.stringify(result), /private-fixture|upstream payload/);
    if (status === 504) t.diagnostic(JSON.stringify(result));
  }
});
