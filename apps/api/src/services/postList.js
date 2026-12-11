import { dateRangeMatch, storedInstant } from "./listDateRange.js";

export const POST_LIST_DEFAULT_PER_PAGE = 10;
export const POST_LIST_MAX_PER_PAGE = 100;

const POST_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i;

export function toIsoPostTimestamp(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  if (typeof value !== "string") return null;

  const match = POST_TIMESTAMP_PATTERN.exec(value);
  if (!match) return null;
  const [, year, month, day] = match;
  // Date.parse can normalize an impossible calendar day, so verify the day separately.
  const calendarDate = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (calendarDate.getUTCDate() !== Number(day)) return null;
  const timestamp = new Date(value);
  return Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null;
}

function normalizeProviderPostUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return new URL(value.trim()).protocol === "https:" ? value.trim() : null;
  } catch {
    return null;
  }
}

export function providerFieldsFromGooglePost(post = {}) {
  return {
    provider_post_name: post.name || null,
    provider_post_url: normalizeProviderPostUrl(post.searchUrl),
    ...(toIsoPostTimestamp(post.createTime) && { provider_created_at: post.createTime }),
    ...(toIsoPostTimestamp(post.updateTime) && { provider_updated_at: post.updateTime }),
  };
}

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  error.code = "bad_request";
  return error;
}

function positiveInteger(value, fallback, name) {
  if (value === undefined || value === null || value === "") return fallback;
  const normalized = String(value).trim();
  if (!/^\d+$/.test(normalized)) throw badRequest(`${name} must be a positive integer`);
  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw badRequest(`${name} must be a positive integer`);
  }
  return parsed;
}

export function normalizePostListQuery(query = {}) {
  const page = positiveInteger(query.page, 1, "page");
  const requestedPerPage = positiveInteger(
    query.perPage ?? query.per_page,
    POST_LIST_DEFAULT_PER_PAGE,
    "perPage",
  );
  const rawStatus = String(query.status ?? "").trim().toLowerCase();

  return {
    keyword: String(query.keyword ?? "").trim().slice(0, 200),
    status: rawStatus === "all" ? "" : rawStatus,
    page,
    perPage: Math.min(requestedPerPage, POST_LIST_MAX_PER_PAGE),
  };
}

export function createKeywordRegex(keyword) {
  const escaped = String(keyword).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escaped, "i");
}

export function buildPostListFilter({
  baseFilter,
  keyword = "",
  status = "",
  matchingLocationIds = [],
}) {
  const filter = { ...baseFilter };
  if (status) filter.status = status;

  if (keyword) {
    const pattern = createKeywordRegex(keyword);
    filter.$or = [
      { summary: pattern },
      { location_id: pattern },
      { provider_post_name: pattern },
      { status: pattern },
      { provider_error: pattern },
    ];
    if (matchingLocationIds.length) {
      filter.$or.push({ location_id: { $in: matchingLocationIds } });
    }
  }

  return filter;
}
export function postDateMatch(bounds) {
  return dateRangeMatch({ $switch: {
    branches: [
      { case: { $eq: ["$status", "published"] },
        then: { $ifNull: [storedInstant("$published_at"), storedInstant("$provider_created_at")] } },
      { case: { $eq: ["$status", "scheduled"] }, then: storedInstant("$scheduled_at") },
    ],
    default: storedInstant("$created_at"),
  } }, bounds);
}
