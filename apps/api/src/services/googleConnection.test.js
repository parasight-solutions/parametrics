import assert from "node:assert/strict";
import test, { after } from "node:test";
import { connection } from "../lib/queues.js";
import { publishPostNow } from "../routes/posts.js";
import { backgroundGoogleWorkFence, disconnectGoogle, googleWorkFence } from "./googleConnection.js";
import { restoreGoogleWorkspaces, saveGoogleConfiguration, switchGoogleIdentity } from "./googleConfiguration.js";
import { resolveCanonicalGoogleIntegration } from "./googleSelection.js";
import { recoverGoogleWork } from "./googleWorkRecovery.js";
import { runReviewSyncJob } from "./reviewSync.js";
import { runManualPostSync } from "./manualPostSync.js";
import { requireUserLocationAccess } from "./ownership.js";
import { applyGoogleWorkspaceMigration, inspectGoogleWorkspaceMigration } from "./googleWorkspaceMigration.js";

after(() => connection.disconnect());

function read(doc, path) {
  return path.split(".").reduce((object, key) => object?.[key], doc);
}
function write(doc, path, value) {
  const keys = path.split(".");
  const key = keys.pop();
  const target = keys.reduce((object, name) => (object[name] ??= {}), doc);
  if (value === undefined) delete target[key];
  else target[key] = structuredClone(value);
}
const equal = (a, b) => b == null ? a == null : JSON.stringify(a) === JSON.stringify(b);
function matches(doc, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === "$or") return expected.some((branch) => matches(doc, branch));
    const value = read(doc, key);
    if (expected && typeof expected === "object" && !(expected instanceof Date)) {
      if ("$in" in expected) return expected.$in.some((item) => equal(value, item));
      if ("$nin" in expected) return !expected.$nin.some((item) => equal(value, item));
      if ("$ne" in expected) return !equal(value, expected.$ne);
      if ("$type" in expected) return typeof value === expected.$type && value !== null;
      if ("$lte" in expected) return value <= expected.$lte;
    }
    return equal(value, expected);
  });
}

function evaluate(expression, doc) {
  if (expression && Object.hasOwn(expression, "$literal")) return expression.$literal;
  if (expression?.$ifNull) {
    const [value, fallback] = expression.$ifNull;
    return evaluate(value, doc) ?? evaluate(fallback, doc);
  }
  if (expression === "$$REMOVE") return undefined;
  if (typeof expression === "string" && expression.startsWith("$")) return read(doc, expression.slice(1));
  if (expression?.$cond) {
    const [criterion, yes, no] = expression.$cond;
    const [field, value] = criterion.$eq ?? criterion.$in;
    const trueBranch = criterion.$eq ? evaluate(field, doc) === value : value.includes(evaluate(field, doc));
    return evaluate(trueBranch ? yes : no, doc);
  }
  return expression;
}

function store(data) {
  let rows = structuredClone(data);
  let transactionTail = Promise.resolve();
  async function transaction(work) {
    const previous = transactionTail;
    const gate = Promise.withResolvers();
    transactionTail = gate.promise;
    await previous;
    const snapshot = structuredClone(rows);
    try {
      return await work({ transaction: true });
    } catch (error) {
      rows = snapshot;
      throw error;
    } finally {
      gate.resolve();
    }
  }
  const collection = (name) => {
    const filterRows = (query) => (rows[name] ??= []).filter((doc) => matches(doc, query));
    const update = (query, change, limit) => {
      const selected = filterRows(query).slice(0, limit);
      for (const row of selected) {
        for (const patch of Array.isArray(change) ? change : [change]) {
          const existing = structuredClone(row);
          for (const [key, value] of Object.entries(patch.$set || {})) {
            write(row, key, Array.isArray(change) ? evaluate(value, existing) : value);
          }
          for (const key of Array.isArray(patch.$unset) ? patch.$unset : Object.keys(patch.$unset || {})) write(row, key, undefined);
          for (const [key, amount] of Object.entries(patch.$inc || {})) write(row, key, (read(row, key) ?? 0) + amount);
        }
      }
      return { matchedCount: selected.length, modifiedCount: selected.length, row: structuredClone(selected[0] ?? null) };
    };
    return {
      findOne: async (query) => structuredClone(filterRows(query)[0] ?? null),
      countDocuments: async (query) => filterRows(query).length,
      find(query) {
        let limit;
        return { sort() { return this; }, limit(n) { limit = n; return this; },
          toArray: async () => structuredClone(filterRows(query).slice(0, limit)) };
      },
      updateOne: async (query, patch) => update(query, patch, 1),
      insertOne: async (document) => { (rows[name] ??= []).push(structuredClone(document)); },
      updateMany: async (query, patch) => update(query, patch),
      findOneAndUpdate: async (query, patch) => ({ value: update(query, patch, 1).row }),
    };
  };
  return { collection, transaction, rows: (name) => rows[name] };
}

const userId = "owner";
const integrationId = "integration-a";
const account = "accounts/10";
const now = new Date("2026-12-08T12:00:00Z");
const future = new Date("2026-12-08T14:00:00Z");
const past = new Date("2026-12-08T10:00:00Z");
function fixture() {
  const owner = { user_id: userId, provider: "google" };
  const location = (id, providerLocation, binding = {}) => ({
    _id: id, id, ...owner, integration_id: integrationId, provider_account_name: account, provider_location_name: providerLocation,
    ...binding,
  });
  return store({
    google_user_preferences: [{
      ...owner, integration_id: integrationId, provider_account_name: account, provider_subject: "subject-a",
      version: 3, validated_at: past, configuration_hash: "previous",
    }],
    integrations: [
      { _id: "ia", id: integrationId, ...owner, active: true, provider_subject: "subject-a", secrets_json: "fixture" },
      { _id: "ib", id: "integration-b", ...owner, active: true, provider_subject: "subject-b", secrets_json: "second-fixture" },
    ],
    locations: [
      location("loc-a", "locations/100", { post_sync: { last_success_at: past, operation_id: "old" } }),
      location("loc-b", "locations/200"),
      location("other-account", "locations/300", { provider_account_name: "accounts/20" }),
      location("other-user", "locations/400", { user_id: "another-user" }),
    ],
    posts: [
      { _id: "future", id: "future", user_id: userId, location_id: "loc-a", status: "scheduled", scheduled_at: future },
      { _id: "past", id: "past", user_id: userId, location_id: "loc-a", status: "scheduled", scheduled_at: past },
      { _id: "subset", id: "subset", user_id: userId, location_id: "loc-b", status: "scheduled", scheduled_at: future },
      { _id: "old", id: "old", user_id: userId, location_id: "loc-a", status: "published", provider_post_name: "historical" },
      { _id: "other", id: "other", user_id: "another-user", location_id: "other-user", status: "scheduled", scheduled_at: future },
    ],
    review_sync_state: [{ user_id: userId, location_id: "loc-a", status: "running", last_run_id: "run", last_synced_at: past }],
    recurrence_rules: [{ user_id: userId, location_id: "loc-a", enabled: true, schedule_revision: 4, next_slot_at: future }],
  });
}

const disconnect = (db, body = {}) => disconnectGoogle({ userId, integrationId, expectedVersion: 3, now, ...body }, db);
const get = (db, name, id) => db.rows(name).find((row) => row.id === id);
const list = (db) => async () => db.rows("integrations");
const configure = (db, integration = get(db, "integrations", integrationId)) => saveGoogleConfiguration({
  userId, integration, expectedVersion: db.rows("google_user_preferences")[0].version,
  accountName: account, locations: [{ name: "locations/100" }],
}, { ...db, listIntegrations: list(db) });

test("disconnect atomically suspends every account of the requested identity, preserves history and permits exact replay", async () => {
  const db = fixture();
  get(db, "integrations", integrationId).needs_reauth = true;
  const operation = await disconnect(db);
  assert.deepEqual(operation, { connected: false, selectionStatus: "disconnected", version: 4,
    locationsSuspended: 3, postsPaused: 3, publishUncertain: 0 });
  assert.deepEqual(await disconnect(db), operation);
  assert.equal(get(db, "integrations", integrationId).secrets_json, undefined);
  assert.equal(get(db, "integrations", "integration-b").secrets_json, "second-fixture");
  assert.equal(get(db, "locations", "other-account").google_suspension.reason, "google_disconnected");
  assert.equal(get(db, "locations", "other-user").google_suspension, undefined);
  assert.equal(get(db, "posts", "old").status, "published");
  assert.equal(get(db, "posts", "other").paused_reason, undefined);
  assert.deepEqual(get(db, "locations", "loc-a").post_sync, { last_success_at: past });
  assert.deepEqual(db.rows("review_sync_state")[0].last_synced_at, past);
  assert.equal(db.rows("review_sync_state")[0].status, "paused");
  await assert.rejects(disconnect(db, { integrationId: "integration-b" }), { code: "google_disconnect_conflict" });
  await assert.rejects(disconnect(db, { userId: "unrelated" }), { code: "invalid_google_integration" });
  await assert.rejects(disconnect(db, { expectedVersion: 2 }), { code: "google_disconnect_conflict" });
  const unselected = fixture();
  unselected.rows("google_user_preferences").length = 0;
  await assert.rejects(disconnect(unselected), { code: "google_disconnect_conflict" });
  assert.equal(get(unselected, "integrations", integrationId).active, true);
});

test("a competing configuration cannot override a committed disconnect or silently retarget it", async () => {
  const db = fixture();
  const results = await Promise.allSettled([disconnect(db), configure(db)]);
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(results[1].reason.code, "google_identity_selection_mismatch");
  const newDb = fixture();
  await configure(newDb);
  await assert.rejects(disconnect(newDb), { code: "google_disconnect_conflict" });
});

test("OAuth alone and a replacement identity cannot revive work; configuration restores only verified future work", async () => {
  const db = fixture();
  const prior = structuredClone(get(db, "locations", "loc-a"));
  await disconnect(db);
  const pref = db.rows("google_user_preferences")[0];
  assert.equal(resolveCanonicalGoogleIntegration(db.rows("integrations"), pref).status, "disconnected");
  get(db, "integrations", "integration-b").oauth_selection_version = 4;
  await assert.rejects(configure(db, get(db, "integrations", "integration-b")), { code: "google_identity_selection_mismatch" });
  delete get(db, "integrations", "integration-b").oauth_selection_version;
  Object.assign(get(db, "integrations", integrationId), { active: true, connection_status: "connected", oauth_selection_version: 4 });
  await assert.rejects(googleWorkFence(prior, db).check(), { code: "google_disconnected" });
  const result = await configure(db);
  assert.equal(result.locationsRestored, 1);
  assert.equal(result.recoveryPending, true);
  assert.equal(get(db, "locations", "loc-b").google_suspension.reason, "google_disconnected");
  assert.equal(db.rows("recurrence_rules")[0].schedule_revision, 4);
  const createFence = (location) => googleWorkFence(location, db);
  await recoverGoogleWork({ now, ...db, createFence });
  await recoverGoogleWork({ now, ...db, createFence });
  assert.equal(get(db, "posts", "future").paused_reason, undefined);
  assert.equal(get(db, "posts", "future").status, "scheduled");
  assert.equal(get(db, "posts", "past").paused_reason, "google_schedule_missed");
  assert.deepEqual(get(db, "posts", "past").scheduled_at, past);
  assert.equal(get(db, "posts", "subset").paused_reason, "google_disconnected");
  assert.deepEqual(get(db, "locations", "loc-a").google_recovery, { pending: false, resumed: 1, missed: 1 });
  await assert.rejects(googleWorkFence(prior, db).commit(() => assert.fail("stale worker wrote")), { code: "google_disconnected" });
});

test("a Google create in flight across disconnect is never dispatched twice and its exact acknowledgement is retained", async () => {
  const db = fixture();
  const post = get(db, "posts", "future");
  Object.assign(post, { status: "queued", summary: "Existing scheduled content" });
  const location = structuredClone(get(db, "locations", "loc-a"));
  const createFence = (value) => googleWorkFence(value, db);
  const providerStarted = Promise.withResolvers();
  const providerResult = Promise.withResolvers();
  const name = "accounts/10/locations/100/localPosts/450";
  let calls = 0;
  const dependencies = {
    posts: db.collection("posts"),
    authorize: async () => ({ post: structuredClone(get(db, "posts", "future")), location }),
    checkRecurrence: async () => true,
    createFence,
    getIntegration: async () => get(db, "integrations", integrationId),
    ensureToken: async () => ({ access_token: "mock" }),
    createPost: async () => { calls++; providerStarted.resolve(); return providerResult.promise; },
  };
  const attempt = publishPostNow("future", { userId, attemptId: "attempt-one" }, dependencies);
  await Promise.race([providerStarted.promise, attempt]);
  const disconnected = await disconnect(db);
  assert.equal(disconnected.publishUncertain, 1);
  const createTime = "2026-12-08T11:59:58Z";
  providerResult.resolve({ name, createTime });
  await assert.rejects(attempt, { code: "google_publish_uncertain" });
  await assert.rejects(publishPostNow("future", { userId }, dependencies), { code: "post_publish_not_claimed" });
  assert.equal(calls, 1);
  assert.equal(get(db, "posts", "future").publish_dispatch.acknowledged.provider_post_name, name);
  assert.equal(get(db, "posts", "future").status, "draft");
  assert.equal(get(db, "posts", "future").published_at, undefined);
  const acknowledgedAt = get(db, "posts", "future").publish_dispatch.acknowledged_at;
  assert.ok(acknowledgedAt instanceof Date);
  Object.assign(get(db, "integrations", integrationId), { active: true, connection_status: "connected", oauth_selection_version: 4 });
  await configure(db);
  await recoverGoogleWork({ now, ...db, createFence, requireLocation: async () => get(db, "locations", "loc-a") });
  assert.equal(get(db, "posts", "future").status, "published");
  assert.equal(get(db, "posts", "future").provider_post_name, name);
  assert.equal(get(db, "posts", "future").provider_created_at, createTime);
  assert.deepEqual(get(db, "posts", "future").published_at, acknowledgedAt);
  assert.equal(calls, 1);
});

test("queued review jobs and manual post sync stop at the suspended location; a running review cannot save success", async () => {
  const db = fixture();
  const location = structuredClone(get(db, "locations", "loc-a"));
  const createFence = (value) => googleWorkFence(value, db);
  const requestStarted = Promise.withResolvers();
  const providerPage = Promise.withResolvers();
  const running = runReviewSyncJob({ id: "old-job", data: { userId, locationId: location.id } }, {
    getCollection: db.collection,
    createFence,
    getIntegration: async () => get(db, "integrations", integrationId),
    ensureToken: async () => ({ access_token: "mock" }),
    fetchReviews: async () => { requestStarted.resolve(); return providerPage.promise; },
  });
  await Promise.race([running, requestStarted.promise]);
  await disconnect(db);
  providerPage.resolve({ reviews: [], totalReviewCount: 0, nextPageToken: "second-page" });
  assert.deepEqual(await running, { skipped: true, reason: "google_disconnected" });
  const retry = await runReviewSyncJob({ id: "old-job", data: { userId, locationId: location.id } }, {
    getCollection: db.collection,
    ensureToken: async () => assert.fail("stale job reached Google"),
  });
  assert.deepEqual(retry, { skipped: true, reason: "google_disconnected" });
  assert.equal(db.rows("review_sync_state")[0].status, "paused");
  assert.deepEqual(db.rows("review_sync_state")[0].last_synced_at, past);
  await assert.rejects(runManualPostSync({ userId, locationId: location.id }, {
    locations: db.collection("locations"),
    requireLocationAccess: async () => ({ location }),
    createFence,
    getIntegrationById: async () => assert.fail("suspended sync reached the token service"),
  }), { code: "google_disconnected" });
  await assert.rejects(requireUserLocationAccess(userId, location.id, {
    locationsCollection: db.collection("locations"), requireProviderBinding: true,
  }), { code: "google_disconnected" });
});

test("verifying a different GBP account under the same identity leaves the previous account suspended", async () => {
  const db = fixture();
  await disconnect(db);
  const integration = get(db, "integrations", integrationId);
  Object.assign(integration, { active: true, connection_status: "connected", oauth_selection_version: 4 });
  const result = await saveGoogleConfiguration({
    userId, integration, expectedVersion: 4, accountName: "accounts/20",
    locations: [{ name: "locations/300" }],
  }, { ...db, listIntegrations: list(db) });
  assert.equal(result.recoveryPending, true);
  assert.equal(get(db, "locations", "other-account").google_connection_epoch, 1);
  assert.equal(get(db, "locations", "loc-a").google_suspension.reason, "google_disconnected");
  assert.equal(get(db, "posts", "future").paused_reason, "google_disconnected");
});

test("a lost create response remains held after reconnect even when its scheduled time is still in the future", async () => {
  const db = fixture();
  Object.assign(get(db, "posts", "future"), { status: "queued", summary: "Preserved post content" });
  let providerCalls = 0;
  const createFence = (value) => googleWorkFence(value, db);
  const dependencies = {
    posts: db.collection("posts"),
    authorize: async () => ({
      post: structuredClone(get(db, "posts", "future")),
      location: structuredClone(get(db, "locations", "loc-a")),
    }),
    checkRecurrence: async () => true,
    createFence,
    getIntegration: async () => get(db, "integrations", integrationId),
    ensureToken: async () => ({ access_token: "mock" }),
    createPost: async () => { providerCalls++; throw new Error("Provider response lost"); },
  };
  await assert.rejects(publishPostNow("future", { userId }, dependencies), { code: "google_publish_uncertain" });
  await disconnect(db);
  Object.assign(get(db, "integrations", integrationId), { active: true, connection_status: "connected", oauth_selection_version: 4 });
  await configure(db);
  await recoverGoogleWork({ now, ...db, createFence });
  await assert.rejects(publishPostNow("future", { userId, connectionEpoch: 1 }, dependencies), { code: "post_publish_not_claimed" });
  assert.equal(get(db, "posts", "future").paused_reason, "google_publish_uncertain");
  assert.equal(get(db, "posts", "future").published_at, undefined);
  assert.equal(providerCalls, 1);
});

test("switches preserve A's background authorization and restore each identity's last workspace", async () => {
  const db = fixture();
  const preferences = () => db.rows("google_user_preferences")[0];
  const identities = () => db.rows("integrations");
  await configure(db);
  await saveGoogleConfiguration({
    userId, integration: get(db, "integrations", integrationId), expectedVersion: 4,
    accountName: "accounts/20", locations: [{ name: "locations/300" }],
  }, { ...db, listIntegrations: list(db) });
  preferences().workspaces[0].last_location_id = "other-account";
  const beforeSwitch = structuredClone({ integrations: identities(), posts: db.rows("posts") });
  const switched = await switchGoogleIdentity({ userId, integrationId: "integration-b", expectedVersion: 5 }, db);
  assert.equal(switched.selectionStatus, "unselected");
  assert.deepEqual({ integrations: identities(), posts: db.rows("posts") }, beforeSwitch);
  const attempts = await Promise.allSettled([
    saveGoogleConfiguration({
      userId, integration: get(db, "integrations", "integration-b"), expectedVersion: 6,
      accountName: "accounts/30", locations: [{ name: "locations/500" }],
    }, { ...db, listIntegrations: list(db) }),
    switchGoogleIdentity({ userId, integrationId, expectedVersion: 6 }, db),
  ]);
  assert.equal(attempts[0].status, "fulfilled");
  assert.equal(attempts[1].reason.code, "selection_version_conflict");
  const a = get(db, "locations", "loc-a");
  const b = db.rows("locations").find((row) => row.provider_location_name === "locations/500");
  await assert.rejects(googleWorkFence(a, db).check(), { code: "google_disconnected" });
  await backgroundGoogleWorkFence(a, db).check();
  await googleWorkFence(b, db).check();
  const accessOptions = {
    locationsCollection: db.collection("locations"), integrationsCollection: db.collection("integrations"),
    preferencesCollection: db.collection("google_user_preferences"),
    provider: "google", requireProviderBinding: true, requireCanonicalSelection: true,
  };
  await assert.rejects(requireUserLocationAccess(userId, a.id, accessOptions), { code: "canonical_google_selection_mismatch" });
  await requireUserLocationAccess(userId, a.id, { ...accessOptions, backgroundGoogleWork: true });
  await assert.rejects(requireUserLocationAccess("unrelated", a.id, { ...accessOptions, backgroundGoogleWork: true }), { code: "not_found" });

  const restored = await switchGoogleIdentity({ userId, integrationId, expectedVersion: 7 }, db);
  assert.equal(restored.providerAccountName, "accounts/20");
  assert.equal(restored.lastLocationId, "other-account");
  assert.deepEqual(restored.selectedLocationNames, ["locations/300"]);
  await switchGoogleIdentity({ userId, integrationId: "integration-b", expectedVersion: 8 }, db);
  await disconnect(db, { expectedVersion: 9 });
  assert.equal(preferences().integration_id, "integration-b");
  assert.equal(get(db, "locations", "other-account").google_suspension.reason, "google_disconnected");
  await assert.rejects(backgroundGoogleWorkFence(a, db).check(), { code: "google_disconnected" });
  await googleWorkFence(b, db).check();

  const linkedA = get(db, "integrations", integrationId);
  Object.assign(linkedA, { active: true, connection_status: "connected" });
  await db.transaction((session) => restoreGoogleWorkspaces(preferences(), linkedA, new Map([
    ["accounts/10", new Set(["locations/100"])], ["accounts/20", new Set(["locations/300"])],
  ]), session, db.collection));
  assert.equal(preferences().integration_id, "integration-b");
  const recoveredA = get(db, "locations", "loc-a");
  assert.equal(recoveredA.google_connection_epoch, 1);
  await backgroundGoogleWorkFence(recoveredA, db).check();
  await googleWorkFence(b, db).check();
});

test("migration preserves the validated legacy workspace and stages historical bindings without granting access", async () => {
  const storeDb = fixture();
  const db = { databaseName: "fixture", collection: storeDb.collection };
  const before = structuredClone(storeDb.rows("locations"));
  const audit = await inspectGoogleWorkspaceMigration(db, userId);
  assert.equal(audit.status, "ready");
  assert.equal(audit.summary.requiresGoogleVerification, 1);
  assert.equal(storeDb.rows("google_user_preferences")[0].workspaces, undefined);
  const applied = await storeDb.transaction((session) => applyGoogleWorkspaceMigration(db, userId, audit.digest, session));
  assert.equal(applied.version, 4);
  assert.deepEqual(storeDb.rows("locations"), before);
  assert.deepEqual(await inspectGoogleWorkspaceMigration(db, userId), { status: "already_migrated" });
  const blocked = fixture();
  get(blocked, "locations", "other-user").provider_location_name = "locations/100";
  assert.equal((await inspectGoogleWorkspaceMigration({ ...db, collection: blocked.collection }, userId)).reason,
    "ambiguous_google_location_binding");
});
