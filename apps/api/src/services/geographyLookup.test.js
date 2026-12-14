import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LOOKUP_DEFAULT_PER_PAGE,
  LOOKUP_MAX_PER_PAGE,
  listLookup,
  listTimezoneOptions,
  lookupFilter,
  normalizeLookupQuery,
  requireLookupId,
  TIMEZONE_OPTIONS,
} from "./geographyLookup.js";

test("lookup defaults and upper bounds are stable", () => {
  assert.deepEqual(normalizeLookupQuery(), { search: "", page: 1, perPage: LOOKUP_DEFAULT_PER_PAGE });
  assert.equal(normalizeLookupQuery({ perPage: "100000" }).perPage, LOOKUP_MAX_PER_PAGE);
  assert.deepEqual(normalizeLookupQuery({ search: "  ma  ", page: "2", perPage: "10" }), {
    search: "ma", page: 2, perPage: 10,
  });
});

test("invalid lookup search and page inputs fail closed", () => {
  for (const invalid of [
    { page: "0" }, { page: "-1" }, { page: "1.5" }, { page: "12oops" },
    { perPage: "0" }, { perPage: [] }, { search: ["ma"] },
    { search: "x".repeat(101) }, { page: "999999999999999999999999" },
  ]) assert.throws(() => normalizeLookupQuery(invalid), { status: 400 });
});

test("parent id is required and numeric", () => {
  assert.equal(requireLookupId("101", "countryId"), 101);
  assert.equal(requireLookupId(4008, "stateId"), 4008);
  for (const invalid of [undefined, null, "", "IN", "12foo", 0, -1, []]) {
    assert.throws(() => requireLookupId(invalid, "countryId"), { status: 400 });
  }
});

test("free text search is literal and retains parent scope", () => {
  assert.deepEqual(lookupFilter({ country_id: 101 }), { country_id: 101 });
  const filter = lookupFilter({ country_id: 101 }, "M.*");
  assert.equal(filter.country_id, 101);
  assert.equal(filter.name.$options, "i");
  assert.equal(new RegExp(filter.name.$regex, filter.name.$options).test("M.*"), true);
  assert.equal(new RegExp(filter.name.$regex, filter.name.$options).test("Mumbai"), false);
});

test("database list uses stable sort, projection and backend pagination", async () => {
  const rows = [
    { id: 11, name: "Mumbai", country_id: 101, state_id: 4 },
    { id: 12, name: "Murbad", country_id: 101, state_id: 4 },
    { id: 13, name: "Pune", country_id: 101, state_id: 4 },
  ];
  const seen = {};
  const collection = {
    countDocuments: async (filter) => {
      seen.countFilter = filter;
      return rows.filter((row) => row.state_id === filter.state_id && (!filter.name || new RegExp(filter.name.$regex, "i").test(row.name))).length;
    },
    find(filter, { projection }) {
      seen.findFilter = filter;
      seen.projection = projection;
      let pageRows = rows.filter((row) => row.state_id === filter.state_id && (!filter.name || new RegExp(filter.name.$regex, "i").test(row.name)));
      return {
        sort(sort) { seen.sort = sort; pageRows.sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id); return this; },
        skip(skip) { seen.skip = skip; pageRows = pageRows.slice(skip); return this; },
        limit(limit) { seen.limit = limit; pageRows = pageRows.slice(0, limit); return this; },
        toArray: async () => pageRows,
      };
    },
  };
  const result = await listLookup(collection, {
    parent: { state_id: 4 },
    query: { search: "Mu", page: "2", perPage: "1" },
    fields: ["state_id", "country_id"],
  });
  assert.equal(result.pagination.total, 2);
  assert.equal(result.pagination.totalPages, 2);
  assert.deepEqual(result.items.map((row) => row.name), ["Murbad"]);
  assert.deepEqual(seen.findFilter, seen.countFilter);
  assert.deepEqual(seen.sort, { name: 1, id: 1 });
  assert.equal(seen.skip, 1);
  assert.equal(seen.limit, 1);
  assert.equal(seen.projection.state_id, 1);
});

test("timezone catalogue is searchable and never needs a database", () => {
  assert.ok(TIMEZONE_OPTIONS.some((item) => item.value === "UTC"));
  assert.ok(TIMEZONE_OPTIONS.some((item) => item.value === "Asia/Kolkata"));
  const data = listTimezoneOptions({ search: "kolkata", page: "1", perPage: "50" });
  assert.ok(data.items.some((item) => item.value === "Asia/Kolkata"));
  assert.ok(data.items.length <= 50);
  assert.equal(listTimezoneOptions({ perPage: "100000" }).pagination.perPage, 100);
});
