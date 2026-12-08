import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { MongoClient } from "mongodb";
import { disconnectGoogle, googleWorkFence } from "./googleConnection.js";
import { saveGoogleConfiguration } from "./googleConfiguration.js";
import { recoverGoogleWork } from "./googleWorkRecovery.js";

const uri = process.env.GBP_DISCONNECT_TEST_MONGO_URI;

test("MongoDB replica set serializes disconnect against worker writes and resumes only the verified scope", {
  skip: !uri && "Set GBP_DISCONNECT_TEST_MONGO_URI to an isolated loopback replica set",
}, async (t) => {
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/\?directConnection=true&replicaSet=[\w-]+$/);
  const client = await MongoClient.connect(uri, { serverSelectionTimeoutMS: 3000 });
  const db = client.db(`gbp_disconnect_test_${randomUUID().replaceAll("-", "")}`);
  t.after(async () => {
    try { await db.dropDatabase(); } finally { await client.close(); }
  });
  const collection = (name) => db.collection(name);
  const transaction = async (work) => {
    let result;
    await client.withSession((session) => session.withTransaction(async () => { result = await work(session); }));
    return result;
  };
  const deps = { collection, transaction };
  const now = new Date("2030-01-01T12:00:00Z");
  const scope = { user_id: "test-user", provider: "google", integration_id: "test-integration", provider_account_name: "accounts/1" };
  const loc = { ...scope, id: "selected-location", provider_location_name: "locations/1" };
  const partner = { ...scope, id: "untouched-location", provider_location_name: "locations/2" };
  const integration = { user_id: scope.user_id, provider: "google", id: scope.integration_id, provider_subject: "test-subject",
    active: true, secrets_json: "fixture" };
  await collection("integrations").insertOne(integration);
  await collection("google_user_preferences").insertOne({ ...scope, provider_subject: integration.provider_subject, version: 1, validated_at: now });
  await collection("locations").insertMany([loc, partner]);
  await collection("posts").insertMany([
    { id: "future", user_id: scope.user_id, location_id: loc.id, status: "scheduled", scheduled_at: new Date("2030-01-01T13:00:00Z") },
    { id: "missed", user_id: scope.user_id, location_id: loc.id, status: "scheduled", scheduled_at: new Date("2030-01-01T11:55:00Z") },
    { id: "other", user_id: scope.user_id, location_id: partner.id, status: "scheduled", scheduled_at: new Date("2030-01-01T13:00:00Z") },
  ]);
  const fence = googleWorkFence(loc, deps);
  const intents = { userId: scope.user_id, integrationId: integration.id, expectedVersion: 1, now };
  const [disconnect, replay] = await Promise.all([disconnectGoogle(intents, deps), disconnectGoogle(intents, deps)]);
  assert.deepEqual(replay, disconnect);
  assert.equal(disconnect.locationsSuspended, 2);
  assert.equal(disconnect.postsPaused, 3);
  assert.equal((await collection("integrations").findOne({ id: integration.id })).secrets_json, undefined);
  await assert.rejects(fence.commit(() => assert.fail("stale worker write")), { code: "google_disconnected" });

  await collection("integrations").updateOne({ id: integration.id }, {
    $set: { active: true, connection_status: "connected", oauth_selection_version: 2 },
  });
  const reconnecting = await collection("integrations").findOne({ id: integration.id });
  const config = await saveGoogleConfiguration({
    userId: scope.user_id, accountName: scope.provider_account_name, expectedVersion: 2,
    integration: reconnecting, locations: [{ name: loc.provider_location_name }],
  }, { ...deps, listIntegrations: (user, { session }) => collection("integrations").find({ user_id: user }, { session }).toArray() });
  assert.equal(config.locationsRestored, 1);
  const createFence = (target) => googleWorkFence(target, deps);
  await Promise.all([recoverGoogleWork({ now, collection, createFence }), recoverGoogleWork({ now, collection, createFence })]);
  assert.equal((await collection("posts").findOne({ id: "future" })).paused_reason, undefined);
  assert.equal((await collection("posts").findOne({ id: "missed" })).paused_reason, "google_schedule_missed");
  assert.equal((await collection("posts").findOne({ id: "other" })).paused_reason, "google_disconnected");
  assert.deepEqual((await collection("locations").findOne({ id: loc.id })).google_recovery, {
    pending: false, resumed: 1, missed: 1,
  });
  const competingWrites = await Promise.allSettled([
    disconnectGoogle({ ...intents, expectedVersion: 3 }, deps),
    saveGoogleConfiguration({
      userId: scope.user_id, accountName: scope.provider_account_name, expectedVersion: 3,
      integration: reconnecting, locations: [{ name: partner.provider_location_name }],
    }, { ...deps, listIntegrations: (user, { session }) => collection("integrations").find({ user_id: user }, { session }).toArray() }),
  ]);
  assert.equal(competingWrites.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(competingWrites.find((result) => result.status === "rejected").reason.status, 409);
  assert.equal((await collection("google_user_preferences").findOne({ user_id: scope.user_id })).version, 4);
});
