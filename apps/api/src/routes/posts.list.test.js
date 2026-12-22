import assert from "node:assert/strict";
import test from "node:test";

import postsRouter, { getPosts, listAuthorizedPostLocations } from "./posts.js";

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

test("post creation identifies invalid schedule and missing required inputs before lookup", async () => {
  const create = postsRouter.stack.find(({ route }) => route?.path === "/" && route.methods.post).route.stack.at(-1).handle;
  for (const [body, code, field] of [
    [{ scheduleAt: "invalid" }, "invalid_schedule_at", "scheduleAt"],
    [{ publishNow: true }, "bad_request", "locationId"],
    [{ publishNow: true, locationId: "loc" }, "bad_request", "summary"],
  ]) {
    const res = response();
    await create({ user: { user_id: "owner" }, body }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.errors[0].code, code);
    assert.equal(res.body.errors[0].field, field);
  }
});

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
