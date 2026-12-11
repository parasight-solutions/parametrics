import test from "node:test";
import assert from "node:assert/strict";
import { deletePostWithProvider } from "./postDeletion.js";
import {
  buildGoogleRecoveryIdentity,
  buildImportedPost,
  buildGoogleOwnedPostPatch,
  fetchAllGoogleLocalPosts,
  recoverGooglePosts,
  syncGooglePosts,
  validateGooglePostName,
} from "./postSync.js";

const location = {
  id: "loc-1",
  user_id: "user-1",
  organization_id: "org-1",
  client_id: "client-1",
  integration_id: "integration-1",
  provider_account_name: "accounts/123",
  provider_location_name: "locations/456",
};
const postName = "accounts/123/locations/456/localPosts/789";

test("validateGooglePostName accepts only the selected Google location resource", () => {
  assert.deepEqual(validateGooglePostName(postName, location), { valid: true, code: null });
  for (const [name, code] of [
    [null, "provider_post_name_missing"],
    ["not-a-resource", "provider_post_name_malformed"],
    ["accounts/999/locations/456/localPosts/789", "provider_post_name_scope_mismatch"],
    ["accounts/123/locations/999/localPosts/789", "provider_post_name_scope_mismatch"],
  ]) assert.deepEqual(validateGooglePostName(name, location), { valid: false, code });
});

test("buildGoogleOwnedPostPatch distinguishes omission from explicit provider removal", () => {
  const existing = { summary: "Old", image_url: "https://old/image.jpg", call_to_action_type: "CALL", call_to_action_url: "https://old.example" };
  assert.deepEqual(buildGoogleOwnedPostPatch({ googlePost: {}, existingPost: existing, now: new Date(0) }), {
    synced_at: new Date(0), provider_sync_status: "present",
  });
  const patch = buildGoogleOwnedPostPatch({
    googlePost: { summary: "New", media: [], callToAction: null, searchUrl: "https://google.example/post" },
    existingPost: existing,
    now: new Date(1),
  });
  assert.equal(patch.summary, "New");
  assert.equal(patch.image_url, null);
  assert.equal(patch.call_to_action_type, null);
  assert.equal(patch.call_to_action_url, null);
  assert.equal(patch.provider_post_url, "https://google.example/post");
  for (const key of ["status", "scheduled_at", "user_id", "deletion_operation_id"]) assert.equal(Object.hasOwn(patch, key), false);
});

test("fetchAllGoogleLocalPosts follows every token and rejects repeated tokens", async () => {
  const calls = [];
  const result = await fetchAllGoogleLocalPosts({ access: "token", location }, {
    listLocalPosts: async (_access, _account, _location, options) => {
      calls.push(options);
      return calls.length === 1
        ? { localPosts: [{ name: postName }], nextPageToken: "next" }
        : { localPosts: [{ name: `${postName}-2` }] };
    },
  });
  assert.equal(result.posts.length, 2);
  assert.deepEqual(calls, [{ pageSize: 100 }, { pageSize: 100, pageToken: "next" }]);
  await assert.rejects(
    fetchAllGoogleLocalPosts({ access: "token", location }, {
      listLocalPosts: async () => ({ localPosts: [], nextPageToken: "same" }),
    }),
    (error) => error.code === "google_posts_repeated_page_token",
  );
});

test("fetchAllGoogleLocalPosts enforces page and record bounds", async () => {
  await assert.rejects(
    fetchAllGoogleLocalPosts({ access: "token", location, maxPages: 1 }, {
      listLocalPosts: async () => ({ localPosts: [], nextPageToken: "next" }),
    }),
    (error) => error.code === "google_posts_page_limit",
  );
  await assert.rejects(
    fetchAllGoogleLocalPosts({ access: "token", location, maxPosts: 1 }, {
      listLocalPosts: async () => ({ localPosts: [{ name: postName }, { name: `${postName}-2` }] }),
    }),
    (error) => error.code === "google_posts_record_limit",
  );
});

function memoryPosts(seed = []) {
  const docs = seed.map((doc) => structuredClone(doc));
  let writes = 0;
  return {
    docs,
    get writes() { return writes; },
    async findRelevant() { return docs.map((doc) => structuredClone(doc)); },
    async findOne(filter) {
      const doc = docs.find((item) => item._id === filter._id);
      return doc ? structuredClone(doc) : null;
    },
    async updateOne(filter, update, options) {
      writes += 1;
      const existing = docs.find((doc) => doc._id === filter._id);
      if (existing) return { matchedCount: 1, upsertedCount: 0 };
      assert.deepEqual(Object.keys(update), ["$setOnInsert"]);
      assert.equal(options.upsert, true);
      docs.push(structuredClone(update.$setOnInsert));
      return { matchedCount: 0, upsertedCount: 1 };
    },
  };
}

function recoveryDeps(posts, pages) {
  let page = 0;
  return {
    posts,
    ensureAccessToken: async () => ({ access_token: "token" }),
    listAccounts: async () => ({ accounts: [{ name: location.provider_account_name }] }),
    listLocations: async () => ({ locations: [{ name: location.provider_location_name }] }),
    listLocalPosts: async () => pages[page++] || { localPosts: [] },
  };
}

test("recoverGooglePosts fetches all pages before touching MongoDB", async () => {
  const posts = memoryPosts();
  let reads = 0;
  posts.findRelevant = async () => { reads += 1; return []; };
  const deps = recoveryDeps(posts, [{ localPosts: [{ name: postName }], nextPageToken: "next" }]);
  deps.listLocalPosts = async (_a, _b, _c, options) => {
    if (options.pageToken) throw Object.assign(new Error("provider failed"), { code: "provider_failed" });
    return { localPosts: [{ name: postName }], nextPageToken: "next" };
  };
  await assert.rejects(recoverGooglePosts({ location, integration: { id: location.integration_id }, apply: true }, deps));
  assert.equal(reads, 0);
  assert.equal(posts.writes, 0);
});

test("recoverGooglePosts dry-run classifies missing, existing, invalid, duplicate, and conflicts without writes", async () => {
  const existing = { _id: "legacy", provider_post_name: `${postName}-existing`, ...location, location_id: location.id };
  const conflict = { _id: "foreign", provider_post_name: `${postName}-conflict`, user_id: "other" };
  const posts = memoryPosts([existing, conflict]);
  const duplicateName = `${postName}-duplicate`;
  const names = [postName, `${postName}-existing`, `${postName}-conflict`, "bad", duplicateName, duplicateName];
  const result = await recoverGooglePosts(
    { location, integration: { id: location.integration_id }, apply: false },
    recoveryDeps(posts, [{ localPosts: names.map((name) => ({ name })) }]),
  );
  assert.equal(result.eligible, 1);
  assert.equal(result.existing, 1);
  assert.equal(result.invalid, 3);
  assert.equal(result.conflicts, 1);
  assert.equal(result.inserted, 0);
  assert.equal(posts.writes, 0);
});

test("recoverGooglePosts apply is idempotent and concurrent calls converge", async () => {
  const posts = memoryPosts();
  const run = () => recoverGooglePosts(
    { location, integration: { id: location.integration_id }, apply: true, now: new Date("2026-11-19T10:00:00Z") },
    recoveryDeps(posts, [{ localPosts: [{ name: postName, summary: "Recovered" }] }]),
  );
  const [first, second] = await Promise.all([run(), run()]);
  assert.equal(first.inserted + second.inserted, 1);
  assert.equal(posts.docs.length, 1);
  assert.equal(posts.docs[0].status, "published");
  const rerun = await run();
  assert.equal(rerun.inserted, 0);
  assert.equal(rerun.existing, 1);
});

test("recoverGooglePosts stops before post listing when account or location access is missing", async () => {
  for (const missing of ["account", "location"]) {
    const posts = memoryPosts();
    let listed = 0;
    const deps = recoveryDeps(posts, []);
    deps.listLocalPosts = async () => { listed += 1; return { localPosts: [] }; };
    if (missing === "account") deps.listAccounts = async () => ({ accounts: [] });
    else deps.listLocations = async () => ({ locations: [] });
    await assert.rejects(
      recoverGooglePosts({ location, integration: { id: location.integration_id }, apply: true }, deps),
      (error) => error.code === `google_${missing}_inaccessible`,
    );
    assert.equal(listed, 0);
    assert.equal(posts.writes, 0);
  }
});

test("recoverGooglePosts reports deterministic id and duplicate local references as conflicts", async () => {
  const identity = buildGoogleRecoveryIdentity({ locationId: location.id, providerPostName: postName });
  for (const seed of [
    [{ _id: identity.mongoId, provider_post_name: `${postName}-other`, ...location, location_id: location.id }],
    [
      { _id: "legacy-1", id: "one", provider_post_name: postName, ...location, location_id: location.id },
      { _id: "legacy-2", id: "two", provider_post_name: postName, ...location, location_id: location.id },
    ],
  ]) {
    const posts = memoryPosts(seed);
    const result = await recoverGooglePosts(
      { location, integration: { id: location.integration_id }, apply: true },
      recoveryDeps(posts, [{ localPosts: [{ name: postName }] }]),
    );
    assert.equal(result.conflicts, 1);
    assert.equal(result.inserted, 0);
    assert.equal(posts.writes, 0);
  }
});

test("Phase 1 recovery skips an intentional-deletion tombstone", async () => {
  const posts = memoryPosts();
  const deps = recoveryDeps(posts, [{ localPosts: [{ name: postName }] }]);
  deps.tombstones = { find: () => ({ toArray: async () => [{ provider_post_name: postName }] }) };
  const result = await recoverGooglePosts({ location, integration: { id: location.integration_id }, apply: true }, deps);
  assert.equal(result.tombstoneSkipped, 1);
  assert.equal(result.inserted, 0);
  assert.equal(posts.writes, 0);
});

test("Phase 1 removes a deterministic import when deletion wins during its upsert", async () => {
  const posts = memoryPosts();
  posts.deleteOne = async (filter) => {
    const index = posts.docs.findIndex((doc) => doc._id === filter._id && doc.origin === "google_imported");
    if (index < 0) return { deletedCount: 0 };
    posts.docs.splice(index, 1); return { deletedCount: 1 };
  };
  let reads = 0;
  const deps = recoveryDeps(posts, [{ localPosts: [{ name: postName }] }]);
  deps.tombstones = { find: () => ({ toArray: async () => (++reads === 1 ? [] : [{ provider_post_name: postName }]) }) };
  const result = await recoverGooglePosts({ location, integration: { id: location.integration_id }, apply: true }, deps);
  assert.equal(result.tombstoneSkipped, 1);
  assert.equal(result.inserted, 0);
  assert.equal(posts.docs.length, 0);
});

test("manual sync imports, updates, and marks provider absence without changing lifecycle status", async () => {
  const fieldsToPreserve = {
    user_id: location.user_id, location_id: location.id, integration_id: location.integration_id,
    published_at: new Date("2026-11-19T10:00:00Z"), scheduled_at: new Date("2026-11-19T09:00:00Z"),
    ai_status: "done", recurrence_rule_id: "rule-1", recurrence_revision: 4,
  };
  const present = { _id: "present", id: "p1", ...location, ...fieldsToPreserve, provider_post_name: postName, status: "published", summary: "Old" };
  const missing = { _id: "missing", id: "p2", ...location, location_id: location.id, provider_post_name: `${postName}-missing`, status: "published" };
  const protectedPost = { _id: "queued", id: "p3", ...location, location_id: location.id, provider_post_name: `${postName}-queued`, status: "queued" };
  const docs = [present, missing, protectedPost].map((doc) => structuredClone(doc));
  const posts = {
    async findRelevant() { return docs.map((doc) => structuredClone(doc)); },
    async findScoped() { return docs.map((doc) => structuredClone(doc)); },
    async findOne(filter) { return docs.find((doc) => doc._id === filter._id) || null; },
    async updateOne(filter, update, options = {}) {
      let doc = docs.find((item) => item._id === filter._id);
      if (!doc && options.upsert) { doc = structuredClone(update.$setOnInsert); docs.push(doc); return { upsertedCount: 1, matchedCount: 0, modifiedCount: 0 }; }
      if (!doc || (filter.status && doc.status !== filter.status)) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(doc, update.$set || {}); for (const key of Object.keys(update.$unset || {})) delete doc[key];
      return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
    },
    async deleteOne() { return { deletedCount: 0 }; },
  };
  const createTime = "2026-11-19T09:59:00Z";
  const updateTime = "2026-11-19T10:01:00Z";
  const result = await syncGooglePosts(
    { location, integration: { id: location.integration_id }, now: new Date("2026-11-19T12:00:00Z") },
    recoveryDeps(posts, [{ localPosts: [
      { name: postName, summary: "New", createTime, updateTime },
      { name: `${postName}-queued` },
      { name: `${postName}-new`, createTime },
    ] }]),
  );
  assert.equal(result.summary.inserted, 1);
  assert.equal(result.summary.updated, 1);
  assert.equal(result.summary.missingOnGoogle, 1);
  assert.equal(result.summary.conflicts, 1);
  assert.equal(docs.find((doc) => doc._id === "present").summary, "New");
  assert.equal(docs.find((doc) => doc._id === "missing").status, "published");
  assert.equal(docs.find((doc) => doc._id === "missing").provider_sync_status, "missing");
  assert.equal(docs.find((doc) => doc._id === "queued").status, "queued");
  const backfilled = docs.find((doc) => doc._id === "present");
  assert.equal(backfilled.provider_created_at, createTime);
  assert.equal(backfilled.provider_updated_at, updateTime);
  for (const [key, value] of Object.entries(fieldsToPreserve)) assert.deepEqual(backfilled[key], value);
  const imported = docs.find((doc) => doc.provider_post_name === `${postName}-new`);
  assert.equal(imported.provider_created_at, createTime);
  assert.equal(imported.provider_updated_at, undefined);
  assert.equal(imported.published_at, undefined);

  const replay = await syncGooglePosts(
    { location, integration: { id: location.integration_id } },
    recoveryDeps(posts, [{ localPosts: [
      { name: postName, createTime: "2026-02-30T00:00:00Z", updateTime: null },
      { name: `${postName}-new` },
    ] }]),
  );
  assert.equal(replay.summary.inserted, 0);
  assert.equal(backfilled.provider_created_at, createTime);
  assert.equal(backfilled.provider_updated_at, updateTime);
  assert.equal(imported.provider_created_at, createTime);
});

test("manual sync cannot backfill a foreign binding or resurrect a tombstoned post", async () => {
  const foreign = { ...location, location_id: location.id, integration_id: "other-integration",
    provider_post_name: postName, status: "published" };
  const tombstoned = `${postName}-deleted`;
  const posts = {
    findRelevant: async () => [foreign],
    findScoped: async () => [],
    updateOne: async () => assert.fail("a foreign or deleted post must not be written"),
  };
  const deps = recoveryDeps(posts, [{ localPosts: [
    { name: postName, createTime: "2026-11-19T10:00:00Z" },
    { name: tombstoned, createTime: "2026-11-19T10:00:00Z" },
  ] }]);
  deps.tombstones = { find: () => ({ toArray: async () => [{ provider_post_name: tombstoned }] }) };
  const { summary } = await syncGooglePosts({ location, integration: { id: location.integration_id } }, deps);
  assert.equal(summary.conflicts, 1);
  assert.equal(summary.tombstoneSkipped, 1);
  assert.equal(summary.inserted, 0);
});

test("location-first manual sync scopes reconciliation by exact user and location without legacy tenancy", async () => {
  const scopedFilters = [];
  const updateFilters = [];
  const own = {
    _id: "own", id: "own", ...location, organization_id: "stale-org", client_id: "stale-client",
    location_id: location.id, provider_post_name: `${postName}-missing`, status: "published",
  };
  const posts = {
    async findRelevant() { return []; },
    find(filter) {
      scopedFilters.push(filter);
      return { async toArray() { return [structuredClone(own)]; } };
    },
    async updateOne(filter) { updateFilters.push(filter); return { matchedCount: 1, modifiedCount: 1 }; },
  };
  const deps = recoveryDeps(posts, [{ localPosts: [] }]);
  deps.locationFirstScope = true;
  const result = await syncGooglePosts(
    { location, integration: { id: location.integration_id }, now: new Date("2026-11-19T12:00:00Z") },
    deps,
  );
  assert.equal(result.summary.missingOnGoogle, 1);
  assert.deepEqual(scopedFilters[0], { user_id: "user-1", location_id: "loc-1" });
  assert.equal(updateFilters[0].user_id, "user-1");
  assert.equal(updateFilters[0].location_id, "loc-1");
  assert.equal(Object.hasOwn(updateFilters[0], "organization_id"), false);
  assert.equal(Object.hasOwn(updateFilters[0], "client_id"), false);
});

test("buildGoogleRecoveryIdentity is stable, scoped, versioned, and UUID-compatible", () => {
  const a = buildGoogleRecoveryIdentity({ locationId: location.id, providerPostName: postName });
  const again = buildGoogleRecoveryIdentity({ locationId: location.id, providerPostName: postName });
  const other = buildGoogleRecoveryIdentity({ locationId: "loc-2", providerPostName: postName });
  assert.deepEqual(a, again);
  assert.match(a.mongoId, /^google-post-recovery:v1:[0-9a-f]{64}$/);
  assert.match(a.postId, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notDeepEqual(a, other);
});

test("buildImportedPost maps a Google post to a deletion-compatible published record", () => {
  const now = new Date("2026-11-19T10:00:00.000Z");
  const identity = buildGoogleRecoveryIdentity({ locationId: location.id, providerPostName: postName });
  const doc = buildImportedPost({
    googlePost: {
      name: postName,
      searchUrl: "https://www.google.com/search?q=post",
      summary: "Recovered post",
      topicType: "STANDARD",
      languageCode: "en-US",
      media: [{ sourceUrl: "https://images.example/post.jpg" }],
      callToAction: { actionType: "LEARN_MORE", url: "https://example.com" },
      createTime: "2026-10-01T00:00:00Z",
      updateTime: "2026-10-02T00:00:00Z",
    },
    location,
    identity,
    now,
  });
  assert.equal(doc._id, identity.mongoId);
  assert.equal(doc.id, identity.postId);
  assert.equal(doc.status, "published");
  assert.equal(doc.origin, "google_imported");
  assert.equal(doc.provider_post_name, postName);
  assert.equal(doc.provider_post_url, "https://www.google.com/search?q=post");
  assert.equal(doc.image_url, "https://images.example/post.jpg");
  assert.equal(doc.user_id, location.user_id);
  assert.equal(doc.organization_id, location.organization_id);
  assert.equal(doc.client_id, location.client_id);
  assert.equal(doc.location_id, location.id);
  assert.equal(doc.integration_id, location.integration_id);
  assert.equal(doc.call_to_action_type, "LEARN_MORE");
  assert.equal(doc.call_to_action_url, "https://example.com");
  assert.equal(doc.scheduled_at, null);
  assert.equal(doc.provider_error, null);
  assert.equal(doc.created_at, now);
  assert.equal(doc.provider_created_at, "2026-10-01T00:00:00Z");
  assert.equal(doc.provider_updated_at, "2026-10-02T00:00:00Z");
  for (const field of ["ai_status", "ai_history", "recurrence", "queue", "publish_attempts"]) {
    assert.equal(Object.hasOwn(doc, field), false);
  }
});

test("an imported post is accepted by the existing Google-first deletion flow", async () => {
  const now = new Date("2026-11-19T10:00:00Z");
  const identity = buildGoogleRecoveryIdentity({ locationId: location.id, providerPostName: postName });
  const imported = buildImportedPost({ googlePost: { name: postName }, location, identity, now });
  let doc = structuredClone(imported);
  const matches = (filter) => Object.entries(filter).every(([key, value]) => {
    if (key === "$or") return value.some(matches);
    if (value && typeof value === "object" && "$exists" in value) return value.$exists ? doc[key] !== undefined : doc[key] === undefined;
    if (value && typeof value === "object" && "$lte" in value) return doc[key] <= value.$lte;
    return doc[key] === value;
  });
  const apply = (update) => { Object.assign(doc, update.$set || {}); for (const key of Object.keys(update.$unset || {})) delete doc[key]; };
  const posts = {
    findOne: async (filter) => doc && matches(filter) ? structuredClone(doc) : null,
    findOneAndUpdate: async (filter, update) => { if (!doc || !matches(filter)) return { value: null }; apply(update); return { value: structuredClone(doc) }; },
    updateOne: async (filter, update) => { if (!doc || !matches(filter)) return { matchedCount: 0 }; apply(update); return { matchedCount: 1 }; },
    deleteOne: async (filter) => { if (!doc || !matches(filter)) return { deletedCount: 0 }; doc = null; return { deletedCount: 1 }; },
  };
  let deletedName;
  const result = await deletePostWithProvider({ post: imported, location, userId: location.user_id, now }, {
    posts,
    operationId: () => "operation-1",
    removePublishJob: async () => {},
    getIntegrationById: async () => ({ id: location.integration_id }),
    ensureAccessToken: async () => ({ access_token: "token" }),
    deleteLocalPost: async (_access, name) => { deletedName = name; },
    persistTombstone: async () => {},
  });
  assert.deepEqual(result, { ok: true, remote: "deleted" });
  assert.equal(deletedName, postName);
  assert.equal(doc, null);
});
