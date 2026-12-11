import assert from "node:assert/strict";
import test from "node:test";

const isolated = process.env.GOOGLE_WORKSPACE_DB_TEST === "1";

test("Mongo replica set isolates OAuth identities, remembered workspaces and background authorization", { skip: !isolated }, async (t) => {
  assert.match(process.env.MONGODB_URI || "", /^mongodb:\/\/127\.0\.0\.1:\d+\/?\?/);
  assert.match(process.env.MONGO_DB || "", /^multi_google_fixture_\w+$/);
  const { col, closeDb, getDb, withMongoTransaction } = await import("../lib/mongo.js");
  t.after(closeDb);
  const { encJson, decJson } = await import("../lib/crypto.js");
  const { ensureAccessToken, listGoogleConnections, upsertGoogleIntegration } = await import("../integrations/google.store.js");
  const { backgroundGoogleWorkFence, disconnectGoogle, googleWorkFence } = await import("./googleConnection.js");
  const { restoreGoogleWorkspaces, saveGoogleConfiguration, switchGoogleIdentity } = await import("./googleConfiguration.js");
  const { getGoogleSelection } = await import("./googleSelection.js");
  const integrations = await col("integrations");
  const preferences = await col("google_user_preferences");
  const locations = await col("locations");
  const userId = "fixture-owner";
  assert.equal(await preferences.countDocuments(), 0);
  await preferences.createIndex({ user_id: 1 }, { unique: true });
  await integrations.createIndex({ user_id: 1, provider: 1, provider_subject: 1 }, { unique: true });

  const link = (subject, version, refresh = `${subject}-refresh`, restoreWorkspaces) => upsertGoogleIntegration(userId, {
    provider: "google", provider_subject: subject, provider_email: `${subject}@test.invalid`, needs_reauth: false,
    secrets_json: encJson({ access_token: `${subject}-access`, refresh_token: refresh, expiry_date: 1 }),
  }, { selectionVersion: version, restoreWorkspaces });
  const a = await link("A", null);
  const b = await link("B", 1);
  assert.notEqual(a.id, b.id);
  assert.equal((await getGoogleSelection(userId)).integration_id, a.id);
  const safe = JSON.stringify(await listGoogleConnections(userId));
  assert.match(safe, /A@test.invalid/);
  assert.doesNotMatch(safe, /access_token|refresh_token|secrets_json/);

  const renewedA = await link("A", 1, null);
  assert.equal(renewedA.id, a.id);
  const loadCreds = async (id) => decJson((await integrations.findOne({ id })).secrets_json);
  assert.equal((await loadCreds(a.id)).refresh_token, "A-refresh");
  assert.equal((await loadCreds(b.id)).refresh_token, "B-refresh");
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://oauth2.googleapis.com/token");
    assert.equal(new URLSearchParams(options.body).get("refresh_token"), "A-refresh");
    return new Response(JSON.stringify({ access_token: "renewed-a", expires_in: 3600 }));
  });
  assert.deepEqual(await ensureAccessToken(renewedA), { access_token: "renewed-a" });
  assert.equal((await loadCreds(b.id)).access_token, "B-access");

  const configure = (integration, accountName, name, expectedVersion) => saveGoogleConfiguration({
    userId, integration, accountName, expectedVersion, locations: [{ name }],
  });
  await configure(a, "accounts/101", "locations/1001", 1);
  await configure(a, "accounts/102", "locations/1002", 2);
  const aLocation = await locations.findOne({ provider_location_name: "locations/1002" });
  await preferences.updateOne({ user_id: userId, version: 3, "workspaces.provider_account_name": "accounts/102" },
    { $set: { "workspaces.$.last_location_id": aLocation.id } });
  const [switched, linkedConcurrently] = await Promise.allSettled([
    switchGoogleIdentity({ userId, integrationId: b.id, expectedVersion: 3 }),
    link("concurrent-oauth", 3),
  ]);
  assert.equal(switched.status, "fulfilled");
  if (linkedConcurrently.status === "rejected") assert.equal(linkedConcurrently.reason.code, "google_disconnected");
  assert.equal((await getGoogleSelection(userId)).integration_id, b.id);
  await assert.rejects(link("late-oauth", 3), { code: "google_disconnected" });
  assert.equal(await integrations.countDocuments(), linkedConcurrently.status === "fulfilled" ? 3 : 2);
  await assert.rejects(configure(b, "accounts/202", "locations/1002", 4), { code: "google_location_binding_conflict" });
  await configure(b, "accounts/202", "locations/2002", 4);
  const bLocation = await locations.findOne({ provider_location_name: "locations/2002" });
  await assert.rejects(googleWorkFence(aLocation).check(), { code: "google_disconnected" });
  await backgroundGoogleWorkFence(aLocation).commit(async (session) => {
    assert.equal(session.inTransaction(), true);
  });
  await assert.rejects(switchGoogleIdentity({ userId: "other-user", integrationId: a.id }), { code: "invalid_google_integration" });

  const { connection } = await import("../lib/queues.js");
  t.after(() => connection.disconnect());
  const { publishPostNow } = await import("../routes/posts.js");
  const { runReviewSyncJob } = await import("./reviewSync.js");
  const { tickScheduledRecurrence } = await import("./scheduledRecurrence.js");
  const posts = await col("posts");
  await posts.insertOne({ id: "a-post", user_id: userId, location_id: aLocation.id, integration_id: a.id,
    status: "queued", summary: "Fixture post" });
  const createPost = t.mock.fn(async (token, account, location) => {
    assert.deepEqual([token, account, location], ["fixture-token", "accounts/102", "locations/1002"]);
    return {
      name: "accounts/102/locations/1002/localPosts/321",
      createTime: "2026-03-08T06:59:00Z",
      updateTime: "2026-03-08T07:02:00Z",
    };
  });
  const ensureToken = async (identity) => {
    assert.equal(identity.id, a.id);
    return { access_token: "fixture-token" };
  };
  await publishPostNow("a-post", { userId }, { ensureToken, createPost });
  const published = await posts.findOne({ id: "a-post" });
  await publishPostNow("a-post", { userId }, { ensureToken, createPost });
  assert.equal(published.status, "published");
  assert.ok(published.published_at instanceof Date);
  assert.equal(published.provider_created_at, "2026-03-08T06:59:00Z");
  assert.equal(published.provider_updated_at, "2026-03-08T07:02:00Z");
  assert.deepEqual((await posts.findOne({ id: "a-post" })).published_at, published.published_at);
  assert.equal(createPost.mock.callCount(), 1);
  await runReviewSyncJob({ id: "a-reviews", data: { userId, locationId: aLocation.id } }, {
    ensureToken,
    fetchReviews: async (account, location, token) => {
      assert.deepEqual([token, account, location], ["fixture-token", "accounts/102", "locations/1002"]);
      return { reviews: [], totalReviewCount: 0 };
    },
  });
  assert.equal((await (await col("review_sync_state")).findOne({ user_id: userId, location_id: aLocation.id })).status, "ok");
  await (await col("location_ai_profiles")).insertOne({
    user_id: userId, location_id: aLocation.id, schema_version: 1, timezone: "Asia/Kolkata",
  });
  await (await col("recurrence_rules")).insertOne({
    id: "a-rule", user_id: userId, location_id: aLocation.id, enabled: true, schedule_revision: 2,
    start_date: "2031-01-04", end_date: "2031-01-04", window_start: "10:00", window_end: "18:00",
    timezone: "Asia/Kolkata", frequency: "daily", count: 3, mode: "auto", next_slot_at: new Date("2031-01-04T04:30Z"),
  });
  const enqueue = t.mock.fn(async () => {});
  const now = new Date("2031-01-04T04:15Z");
  await tickScheduledRecurrence({ now, enqueue });
  await tickScheduledRecurrence({ now, enqueue });
  assert.equal(enqueue.mock.callCount(), 1);
  assert.equal(await posts.countDocuments({ user_id: userId, location_id: aLocation.id, recurrence_rule_id: "a-rule" }), 1);

  const concurrent = await Promise.allSettled([
    switchGoogleIdentity({ userId, integrationId: a.id, expectedVersion: 5 }),
    configure(b, "accounts/203", "locations/2003", 5),
  ]);
  assert.equal(concurrent.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(concurrent.find(({ status }) => status === "rejected").reason.status, 409);
  let current = await getGoogleSelection(userId);
  if (current.integration_id !== a.id) {
    const restored = await switchGoogleIdentity({ userId, integrationId: a.id, expectedVersion: current.version });
    assert.equal(restored.lastLocationId, aLocation.id);
  } else {
    assert.equal(concurrent[0].value.lastLocationId, aLocation.id);
  }
  current = await getGoogleSelection(userId);
  await switchGoogleIdentity({ userId, integrationId: b.id, expectedVersion: current.version });
  current = await getGoogleSelection(userId);
  await disconnectGoogle({ userId, integrationId: a.id, expectedVersion: current.version });
  current = await getGoogleSelection(userId);
  assert.equal(current.integration_id, b.id);
  assert.equal(await locations.countDocuments({ integration_id: a.id, "google_suspension.reason": "google_disconnected" }), 2);
  assert.equal(await locations.countDocuments({ integration_id: b.id, google_suspension: { $ne: null } }), 0);
  await link("A", current.version, "fresh-a-refresh", (selection, identity, session) =>
    restoreGoogleWorkspaces(selection, identity, new Map([
      ["accounts/101", new Set(["locations/1001"])], ["accounts/102", new Set(["locations/1002"])],
    ]), session));
  await assert.rejects(backgroundGoogleWorkFence(aLocation).check(), { code: "google_disconnected" });
  const recovered = await locations.findOne({ id: aLocation.id });
  assert.equal(recovered.google_connection_epoch, 1);
  await backgroundGoogleWorkFence(recovered).check();
  await backgroundGoogleWorkFence(bLocation).check();
  assert.equal((await getGoogleSelection(userId)).integration_id, b.id);
  assert.equal((await loadCreds(b.id)).refresh_token, "B-refresh");

  const legacyUser = "legacy-owner";
  await integrations.insertOne({ id: "legacy-integration", user_id: legacyUser, provider: "google", provider_subject: "legacy-subject" });
  await preferences.insertOne({ user_id: legacyUser, integration_id: "legacy-integration", provider_subject: "legacy-subject",
    provider_account_name: "accounts/10", version: 2, validated_at: new Date("2026-03-01T00:00:00Z") });
  await locations.insertOne({ id: "legacy-location", user_id: legacyUser, provider: "google", integration_id: "legacy-integration",
    provider_account_name: "accounts/10", provider_location_name: "locations/10" });
  const { applyGoogleWorkspaceMigration, inspectGoogleWorkspaceMigration } = await import("./googleWorkspaceMigration.js");
  const database = await getDb();
  const audit = await inspectGoogleWorkspaceMigration(database, legacyUser);
  assert.equal(audit.status, "ready");
  assert.equal((await getGoogleSelection(legacyUser)).workspaces, undefined);
  await assert.rejects(withMongoTransaction((session) => applyGoogleWorkspaceMigration(database, legacyUser, "old-digest", session)),
    /audit changed/);
  const migrated = await withMongoTransaction((session) => applyGoogleWorkspaceMigration(database, legacyUser, audit.digest, session));
  assert.equal(migrated.version, 3);
  assert.equal((await locations.findOne({ id: "legacy-location" })).provider_location_name, "locations/10");
  assert.deepEqual(await inspectGoogleWorkspaceMigration(database, legacyUser), { status: "already_migrated" });
});
