import test from "node:test";
import assert from "node:assert/strict";
import { listDateBounds, readListDateRange } from "./listDateRange.js";
import {
  buildPostListFilter,
  normalizePostListQuery,
  providerFieldsFromGooglePost,
} from "./postList.js";

test("post list query defaults to the first page with ten rows", () => {
  assert.deepEqual(normalizePostListQuery({}), {
    keyword: "",
    status: "",
    page: 1,
    perPage: 10,
  });
});

test("post list query normalizes filters and caps perPage", () => {
  assert.deepEqual(
    normalizePostListQuery({
      keyword: "  Summer + Sale  ",
      status: " PUBLISHED ",
      page: "3",
      perPage: "500",
    }),
    {
      keyword: "Summer + Sale",
      status: "published",
      page: 3,
      perPage: 100,
    },
  );
  assert.equal(normalizePostListQuery({ status: "all" }).status, "");
});

test("post list query rejects invalid page values", () => {
  for (const page of ["zero", "0", "1.5", -1]) {
    assert.throws(
      () => normalizePostListQuery({ page }),
      (error) => error?.status === 400 && error?.code === "bad_request",
    );
  }
});

test("post list filter treats keyword metacharacters literally", () => {
  const filter = buildPostListFilter({
    baseFilter: { user_id: "user-1" },
    keyword: "a+b",
    status: "published",
    matchingLocationIds: ["location-2"],
  });

  assert.equal(filter.user_id, "user-1");
  assert.equal(filter.status, "published");
  assert.equal(filter.$or[0].summary.test("A+B offer"), true);
  assert.equal(filter.$or[0].summary.test("ab offer"), false);
  assert.deepEqual(filter.$or.at(-1), {
    location_id: { $in: ["location-2"] },
  });
});

test("Google post fields preserve the resource name and public search URL", () => {
  assert.deepEqual(
    providerFieldsFromGooglePost({
      name: "accounts/1/locations/2/localPosts/3",
      searchUrl: "https://posts.gle/example",
      createTime: "2026-03-08T01:30:00.123456789-05:00",
      updateTime: "2026-03-08T07:00:00Z",
    }),
    {
      provider_post_name: "accounts/1/locations/2/localPosts/3",
      provider_post_url: "https://posts.gle/example",
      provider_created_at: "2026-03-08T01:30:00.123456789-05:00",
      provider_updated_at: "2026-03-08T07:00:00Z",
    },
  );

  assert.deepEqual(providerFieldsFromGooglePost({ name: "post-name" }), {
    provider_post_name: "post-name",
    provider_post_url: null,
  });

  assert.deepEqual(
    providerFieldsFromGooglePost({ name: "post-name", searchUrl: "javascript:alert(1)" }),
    {
      provider_post_name: "post-name",
      provider_post_url: null,
    },
  );
});
test("list date ranges accept optional strict calendar dates", () => {
  assert.equal(readListDateRange({ startDate: "", endDate: "" }), null);
  assert.deepEqual(readListDateRange({ startDate: "2028-02-29" }), { start: "2028-02-29", end: null });
  assert.deepEqual(readListDateRange({ endDate: "2026-03-08" }), { start: null, end: "2026-03-08" });
  for (const value of ["2026-02-29", "2028-02-30", "2026-1-01", " 2026-01-01", "2026-01-01T00:00:00Z", ["2026-01-01"]]) {
    assert.throws(() => readListDateRange({ startDate: value }), { status: 400, code: "bad_request" });
  }
  assert.throws(() => readListDateRange({ startDate: "2026-01-02", endDate: "2026-01-01" }), /on or before/);
});

test("inclusive end uses the next local date across DST and fractional offsets", () => {
  const equalDay = (date, zone, start, end) => {
    const result = listDateBounds({ start: date, end: date }, zone);
    assert.equal(result.start.toISOString(), start);
    assert.equal(result.end.toISOString(), end);
  };
  equalDay("2026-03-08", "America/New_York", "2026-03-08T05:00:00.000Z", "2026-03-09T04:00:00.000Z");
  equalDay("2026-11-01", "America/New_York", "2026-11-01T04:00:00.000Z", "2026-11-02T05:00:00.000Z");
  equalDay("2026-11-01", "America/Havana", "2026-11-01T04:00:00.000Z", "2026-11-02T05:00:00.000Z");
  equalDay("2026-03-08", "Asia/Kathmandu", "2026-03-07T18:15:00.000Z", "2026-03-08T18:15:00.000Z");
  assert.deepEqual(listDateBounds({ start: "2026-03-08", end: null }, "UTC"), { start: new Date("2026-03-08"), end: null });
  assert.deepEqual(listDateBounds({ start: null, end: "2026-03-08" }, "UTC"), { start: null, end: new Date("2026-03-09") });
});
