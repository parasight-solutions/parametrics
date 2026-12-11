import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";

import { getPosts, listAuthorizedPostLocations } from "./posts.js";
import { getReviews } from "./reviews.js";
import { LOCATION_AI_PROFILE_SCHEMA_VERSION } from "../services/locationAiProfile.js";

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function cursor(rows = []) {
  return {
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    async toArray() { return rows; },
  };
}

test("missing or blank location returns an empty validated page without database reads", async () => {
  for (const query of [{ page: "2", perPage: "5" }, { locationId: "   ", page: "2", perPage: "5" }]) {
    let reads = 0;
    const res = response();
    await getPosts({ user: { user_id: "user-1" }, query }, res, {
      getCollection: async () => { reads += 1; },
    });
    assert.equal(reads, 0);
    assert.deepEqual(res.body.data, {
      posts: [],
      pagination: { page: 2, perPage: 5, total: 0, totalPages: 0 },
      lastSyncedAt: null,
    });
  }
});

test("all mode scopes posts and keyword location matching to authorized locations", async () => {
  const queries = [];
  const postRows = [{
    id: "post-1", user_id: "user-1", organization_id: "org-1", client_id: "client-1",
    location_id: "loc-1", summary: "Summer", status: "published", created_at: new Date(),
  }];
  const posts = {
    countDocuments: async (filter) => { queries.push({ count: filter }); return 1; },
    find: (filter) => { queries.push({ find: filter }); return cursor(postRows); },
  };
  const locations = {
    find: (filter) => { queries.push({ locations: filter }); return cursor([{ id: "loc-1", title: "Central" }]); },
  };
  const res = response();
  await getPosts({ user: { user_id: "user-1" }, query: {
    locationId: "all", keyword: "central", status: "published", page: "1", perPage: "10",
  } }, res, {
    getCollection: async (name) => name === "posts" ? posts : locations,
    listAuthorizedLocations: async () => [
      { id: "loc-1", user_id: "user-1", organization_id: "org-1", client_id: "client-1" },
      { id: "loc-2", user_id: "user-1", organization_id: "org-2", client_id: "client-2" },
    ],
  });

  assert.deepEqual(queries.find((item) => item.locations).locations.id, { $in: ["loc-1", "loc-2"] });
  const filter = queries.find((item) => item.count).count;
  assert.deepEqual(filter.location_id, { $in: ["loc-1", "loc-2"] });
  assert.equal(filter.status, "published");
  assert.equal(res.body.data.posts.length, 1);
  assert.equal(res.body.data.lastSyncedAt, null);
});

test("specific location remains canonically scoped and exposes only its successful sync timestamp", async () => {
  const timestamp = new Date("2026-11-30T06:00:00.000Z");
  let postFilter;
  const res = response();
  await getPosts({ user: { user_id: "user-1" }, query: { locationId: "loc-1" } }, res, {
    requireAccess: async () => ({ location: {
      id: "loc-1", user_id: "user-1", organization_id: "org-1", client_id: "client-1",
      post_sync: { last_success_at: timestamp },
    } }),
    getCollection: async (name) => name === "posts" ? {
      countDocuments: async (filter) => { postFilter = filter; return 0; },
      find: () => cursor([]),
    } : { find: () => cursor([]) },
  });
  assert.deepEqual(postFilter, {
    user_id: "user-1", location_id: "loc-1",
  });
  assert.equal(res.body.data.lastSyncedAt, "2026-11-30T06:00:00.000Z");
});

test("the listing returns ISO timestamps for acknowledgements and provider dates, with stable nulls", async () => {
  const post = { user_id: "user-1", location_id: "loc-1", status: "published" };
  const rows = [
    { ...post, id: "local", published_at: new Date("2026-03-08T07:00:00Z"),
      provider_created_at: "2026-03-08T01:59:00-05:00", provider_updated_at: "2026-03-08T07:02:00Z" },
    { ...post, id: "imported", provider_created_at: new Date("2026-03-08T06:59:00Z"),
      provider_updated_at: "2026-02-30T00:00:00Z" },
  ];
  const res = response();
  await getPosts({ user: { user_id: "user-1" }, query: { locationId: "loc-1" } }, res, {
    requireAccess: async () => ({ location: { id: "loc-1", user_id: "user-1" } }),
    getCollection: async (name) => name === "posts"
      ? { countDocuments: async () => rows.length, find: () => cursor(rows) }
      : { find: () => cursor([]) },
  });
  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.data.posts.map(({ published_at, provider_created_at, provider_updated_at }) =>
    [published_at, provider_created_at, provider_updated_at]), [
    ["2026-03-08T07:00:00.000Z", "2026-03-08T06:59:00.000Z", "2026-03-08T07:02:00.000Z"],
    [null, "2026-03-08T06:59:00.000Z", null],
  ]);
});

test("location-first specific listing scopes only by authenticated user and location", async () => {
  let postFilter;
  const res = response();
  await getPosts({ user: { user_id: "user-1" }, query: { locationId: "loc-1" } }, res, {
    env: { LOCATION_FIRST_POSTS_AUTH_ENABLED: "true" },
    requireAccess: async () => ({ location: {
      id: "loc-1", user_id: "user-1", organization_id: "stale-org", client_id: "stale-client",
    }, authorizationMode: "user_location" }),
    getCollection: async (name) => name === "posts" ? {
      countDocuments: async (filter) => { postFilter = filter; return 0; },
      find: () => cursor([]),
    } : { find: () => cursor([]) },
  });
  assert.deepEqual(postFilter, { user_id: "user-1", location_id: "loc-1" });
});

test("a never-synced selected location returns a null timestamp", async () => {
  const res = response();
  await getPosts({ user: { user_id: "user-1" }, query: { locationId: "loc-1" } }, res, {
    requireAccess: async () => ({ location: {
      id: "loc-1", user_id: "user-1", organization_id: "org-1", client_id: "client-1",
    } }),
    getCollection: async (name) => name === "posts" ? {
      countDocuments: async () => 0, find: () => cursor([]),
    } : { find: () => cursor([]) },
  });
  assert.equal(res.body.data.lastSyncedAt, null);
});

test("location-first all-mode uses owned locations and does not consult organization membership", async () => {
  const candidates = [
    { id: "loc-owned", user_id: "user-1", provider: "google" },
    { id: "loc-denied", user_id: "user-1", provider: "google" },
  ];
  const collections = {
    locations: { find: () => cursor(candidates) },
    integrations: {},
    google_user_preferences: {},
    organization_members: { find: () => { throw new Error("legacy membership must not be read"); } },
  };
  const locations = await listAuthorizedPostLocations({ userId: "user-1" }, {
    env: { LOCATION_FIRST_POSTS_AUTH_ENABLED: "true" },
    getCollection: async (name) => collections[name],
    requireAccess: async ({ locationId }) => {
      if (locationId === "loc-denied") throw Object.assign(new Error("not found"), { status: 404 });
      return { location: candidates[0], authorizationMode: "user_location" };
    },
  });
  assert.deepEqual(locations.map((item) => item.id), ["loc-owned"]);
});

test("bounded Posts and Reviews queries use authorized location days before paging in MongoDB", {
  skip: process.env.LIST_DATE_MONGO_TEST !== "1",
}, async () => {
  const client = new MongoClient("mongodb://127.0.0.1:27031", { serverSelectionTimeoutMS: 3000 });
  const db = client.db(`list_dates_${randomUUID().replaceAll("-", "")}`);
  const india = { id: "india", user_id: "owner", timezone: "Asia/Kolkata" };
  const usa = { id: "usa", user_id: "owner", timezone: "America/New_York" };
  const common = { location_id: india.id, user_id: "owner", summary: "Blue sky", created_at: new Date("2026-03-08T02:00:00Z") };
  const published = { ...common, status: "published" };
  const base = {
    getCollection: async (name) => db.collection(name),
    requireAccess: async ({ userId, locationId }) => {
      const location = [india, usa].find((row) => row.id === locationId && row.user_id === userId);
      if (!location) throw Object.assign(new Error("Location not found"), { status: 404, code: "not_found" });
      return { location };
    },
    listAuthorizedLocations: async () => [india, usa],
  };
  async function list(handler, params) {
    const res = response();
    await handler({ user: { user_id: "owner" }, query: { startDate: "2026-03-08", endDate: "2026-03-08", ...params } }, res, base);
    return res;
  }
  try {
    await db.collection("locations").insertMany([india, usa]);
    await db.collection("location_ai_profiles").insertMany([india, usa].map((row) => ({
      user_id: row.user_id, location_id: row.id, timezone: row.timezone, schema_version: LOCATION_AI_PROFILE_SCHEMA_VERSION,
    })));
    await db.collection("posts").insertMany([
      { ...published, id: "ack", published_at: new Date("2026-03-08T02:00:00Z"), provider_created_at: "2026-03-07T00:00:00Z" },
      { ...published, id: "provider", published_at: "2026-02-30T00:00:00Z", provider_created_at: "2026-03-08T23:59:59.999123456+05:30" },
      { ...published, id: "usa-on-day", location_id: usa.id, published_at: "2026-03-08T05:00:00Z" },
      { ...published, id: "usa-outside", location_id: usa.id, published_at: "2026-03-08T02:00:00Z" },
      { ...published, id: "unconfirmed", published_at: 1772946000000 },
      { ...published, id: "wrong-keyword", summary: "Red sunset", published_at: common.created_at },
      { ...published, id: "other-user", user_id: "other", published_at: common.created_at },
      { ...published, id: "other-location", location_id: "hidden", published_at: common.created_at },
      { ...common, id: "scheduled", status: "scheduled", scheduled_at: "2026-03-08T23:59:59+05:30" },
      { ...common, id: "scheduled-outside", status: "scheduled", scheduled_at: "2026-03-09T00:00:00+05:30" },
      { ...common, id: "draft", status: "draft" },
    ]);
    const first = await list(getPosts, { locationId: "all", status: "published", keyword: "blue", perPage: "2" });
    assert.deepEqual(first.body.data?.pagination, { total: 3, totalPages: 2, page: 1, perPage: 2 }, JSON.stringify(first.body));
    const second = await list(getPosts, { locationId: "all", status: "published", keyword: "blue", perPage: "2", page: "2" });
    assert.deepEqual([...first.body.data.posts, ...second.body.data.posts].map(({ id }) => id).sort(), ["ack", "provider", "usa-on-day"]);
    for (const status of ["scheduled", "draft"]) {
      const res = await list(getPosts, { locationId: india.id, status });
      assert.deepEqual(res.body.data?.posts.map(({ id }) => id), [status], JSON.stringify(res.body));
    }
    assert.equal((await list(getPosts, { locationId: "hidden" })).statusCode, 404);

    const review = { user_id: "owner", location_id: india.id, provider: "google", comment: "Great place", updateTime: "2026-03-23T00:00:00Z" };
    await db.collection("reviews").insertMany([
      { ...review, id: "match", createTime: "2026-03-08T23:59:59.999999999+05:30", reviewReply: { comment: "Thanks" } },
      { ...review, id: "wrong-status", createTime: common.created_at },
      { ...review, id: "wrong-date", createTime: "2026-03-09T00:00:00+05:30", updateTime: common.created_at, reviewReply: { comment: "Thanks" } },
      { ...review, id: "invalid", createTime: "2026-02-30T00:00:00Z" },
      { ...review, id: "missing" },
      { ...review, id: "cross-user", user_id: "other", createTime: common.created_at, reviewReply: { comment: "Thanks" } },
    ]);
    const reviews = await list(getReviews, { locationId: india.id, status: "replied", keyword: "great", perPage: "1" });
    assert.deepEqual(reviews.body.data?.reviews.map(({ id }) => id), ["match"], JSON.stringify(reviews.body));
    assert.deepEqual(reviews.body.data.pagination, { total: 1, totalPages: 1, page: 1, perPage: 1 });
    assert.deepEqual(reviews.body.data.counts, { total: 5, replied: 2, unreplied: 3 });
    assert.equal((await list(getReviews, { locationId: "hidden" })).statusCode, 404);

    await db.collection("location_ai_profiles").deleteOne({ location_id: india.id });
    assert.equal((await list(getReviews, { locationId: india.id })).statusCode, 409);
    assert.equal((await list(getPosts, { locationId: "all" })).statusCode, 409);
    assert.equal((await list(getPosts, { locationId: india.id, startDate: "", endDate: "" })).statusCode, 200);
  } finally {
    if (client.topology?.isConnected()) await db.dropDatabase();
    await client.close();
  }
});
