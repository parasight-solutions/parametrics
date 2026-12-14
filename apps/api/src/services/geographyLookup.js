import { readFileSync } from "node:fs";

const timezoneNames = JSON.parse(readFileSync(new URL("../constants/ianaTimezones.json", import.meta.url), "utf8"));

export const LOOKUP_DEFAULT_PER_PAGE = 50;
export const LOOKUP_MAX_PER_PAGE = 100;

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400, code: "bad_request" });
}

export function normalizeLookupQuery(query = {}) {
  const search = query.search === undefined ? "" : query.search;
  if (typeof search !== "string" || search.trim().length > 100) {
    throw badRequest("search must be text of at most 100 characters");
  }
  const numeric = (value, fallback, key) => {
    if (value === undefined || value === "") return fallback;
    if (typeof value !== "string" && typeof value !== "number") throw badRequest(`${key} must be a positive integer`);
    const raw = String(value);
    if (!/^[1-9]\d*$/.test(raw)) throw badRequest(`${key} must be a positive integer`);
    const number = Number(raw);
    if (!Number.isSafeInteger(number)) throw badRequest(`${key} must be a positive integer`);
    return number;
  };
  return {
    search: search.trim(),
    page: numeric(query.page, 1, "page"),
    perPage: Math.min(numeric(query.perPage, LOOKUP_DEFAULT_PER_PAGE, "perPage"), LOOKUP_MAX_PER_PAGE),
  };
}

export function requireLookupId(value, field) {
  if ((typeof value !== "string" && typeof value !== "number") || !/^[1-9]\d*$/.test(String(value))) {
    throw badRequest(`${field} is required and must be a positive integer`);
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw badRequest(`${field} must be a safe integer`);
  return id;
}

export function lookupFilter(parent = {}, search = "") {
  if (!search) return { ...parent };
  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return { ...parent, name: { $regex: escaped, $options: "i" } };
}

export async function listLookup(collection, { parent = {}, query = {}, fields = [] } = {}) {
  const normalized = normalizeLookupQuery(query);
  const filter = lookupFilter(parent, normalized.search);
  const projection = { _id: 0, id: 1, name: 1 };
  for (const field of fields) projection[field] = 1;
  const [total, rows] = await Promise.all([
    collection.countDocuments(filter),
    collection.find(filter, { projection }).sort({ name: 1, id: 1 })
      .skip((normalized.page - 1) * normalized.perPage).limit(normalized.perPage).toArray(),
  ]);
  return {
    items: rows,
    pagination: {
      page: normalized.page,
      perPage: normalized.perPage,
      total,
      totalPages: Math.ceil(total / normalized.perPage),
    },
  };
}

// An immutable runtime catalogue, not a MongoDB collection. These are IANA zone
// identifiers copied from the existing client fallback (not country-specific offsets).
export const TIMEZONE_OPTIONS = Object.freeze(
  [...new Set(["UTC", "Asia/Kolkata", "Asia/Kathmandu", ...timezoneNames])]
    .filter((zone) => {
      try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; }
      catch { return false; }
    })
    .sort()
    .map((zone) => Object.freeze({
      value: zone,
      label: zone.includes("_") ? `${zone} — ${zone.split("/").at(-1).replaceAll("_", " ")}` : zone,
    })),
);

export function listTimezoneOptions(query = {}) {
  const { search, page, perPage } = normalizeLookupQuery(query);
  const matches = search ? TIMEZONE_OPTIONS.filter(({ value, label }) =>
    value.toLowerCase().includes(search.toLowerCase()) || label.toLowerCase().includes(search.toLowerCase())
  ) : TIMEZONE_OPTIONS;
  return {
    items: matches.slice((page - 1) * perPage, page * perPage),
    pagination: { page, perPage, total: matches.length, totalPages: Math.ceil(matches.length / perPage) },
  };
}
