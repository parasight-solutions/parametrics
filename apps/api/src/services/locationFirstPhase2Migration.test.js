import assert from "node:assert/strict";
import test from "node:test";

import {
  applyLocationFirstPhase2Migration,
  buildLocationFirstPhase2Manifest,
  canonicalJson,
  checksumManifest,
} from "./locationFirstPhase2Migration.js";

const target = {
  userId: "user-1",
  locationId: "location-1",
  integrationId: "integration-approved",
  providerAccountName: "accounts/103094208499803762981",
  providerLocationName: "locations/4394236421618650033",
};

function matches(row, filter = {}) {
  return Object.entries(filter).every(([key, expected]) => row?.[key] === expected);
}

function memoryCollection(rows = [], writes = []) {
  const state = rows.map((row) => structuredClone(row));
  return {
    async findOne(filter) {
      const row = state.find((item) => matches(item, filter));
      return row ? structuredClone(row) : null;
    },
    find(filter = {}) {
      const found = state.filter((item) => matches(item, filter)).map((item) => structuredClone(item));
      return {
        sort() { return this; },
        project() { return this; },
        async toArray() { return found; },
      };
    },
    async countDocuments(filter = {}) { return state.filter((item) => matches(item, filter)).length; },
    async insertOne(document) {
      writes.push({ operation: "insertOne", document: structuredClone(document) });
      if (state.some((item) => item.user_id === document.user_id)) {
        throw Object.assign(new Error("duplicate"), { code: 11000 });
      }
      state.push(structuredClone(document));
      return { acknowledged: true };
    },
    async findOneAndUpdate(filter, update) {
      writes.push({ operation: "findOneAndUpdate", filter: structuredClone(filter) });
      const index = state.findIndex((item) => matches(item, filter));
      if (index < 0) return { value: null };
      state[index] = { ...state[index], ...update.$set, version: state[index].version + update.$inc.version };
      return { value: structuredClone(state[index]) };
    },
    snapshot: () => structuredClone(state),
  };
}

function fixture({ preference = null, location = {}, integration = {}, google = "verified" } = {}) {
  const writes = [];
  const collections = {
    users: memoryCollection([{ id: "user-1" }], writes),
    integrations: memoryCollection([
      { id: "integration-old-1", user_id: "user-1", provider: "google", provider_subject: "old-subject-1", active: true },
      { id: "integration-old-2", user_id: "user-1", provider: "google", provider_subject: "old-subject-2", active: true },
      { id: target.integrationId, user_id: "user-1", provider: "google", provider_subject: "approved-subject", active: true, ...integration },
    ], writes),
    locations: memoryCollection([{
      id: target.locationId,
      user_id: target.userId,
      provider: "google",
      integration_id: target.integrationId,
      provider_account_name: target.providerAccountName,
      provider_location_name: target.providerLocationName,
      organization_id: "org-legacy",
      client_id: "client-legacy",
      ...location,
    }], writes),
    google_user_preferences: memoryCollection(preference ? [preference] : [], writes),
    posts: memoryCollection([{ id: "post-1", user_id: "user-1", location_id: "location-1" }], writes),
    reviews: memoryCollection([{ id: "review-1", user_id: "user-1", location_id: "location-1" }], writes),
    recurrence_rules: memoryCollection([{ id: "rule-1", user_id: "user-1", location_id: "location-1" }], writes),
    reports: memoryCollection([{ id: "report-1", user_id: "user-1", location_id: "location-1" }], writes),
    report_runs: memoryCollection([{ id: "run-1", requested_by_user_id: "user-1", location_id: "location-1" }], writes),
    post_deletion_tombstones: memoryCollection([{ id: "tomb-1", user_id: "user-1", location_id: "location-1" }], writes),
    organization_members: memoryCollection([{ user_id: "user-1", organization_id: "org-legacy" }], writes),
  };
  const db = { collection: (name) => collections[name] || memoryCollection([], writes) };
  const verifyGoogleAccess = async () => google === "verified"
    ? { status: "verified", accountAccessible: true, locationAccessible: true }
    : { status: "blocked", code: google };
  return { db, collections, writes, verifyGoogleAccess };
}

test("canonicalJson sorts object keys recursively and manifest checksums exclude volatile timestamps", async () => {
  assert.equal(canonicalJson({ z: 1, a: { y: 2, b: 3 } }), '{"a":{"b":3,"y":2},"z":1}');
  const first = fixture();
  const second = fixture();
  const a = await buildLocationFirstPhase2Manifest(target, { db: first.db, verifyGoogleAccess: first.verifyGoogleAccess, now: new Date("2026-12-02T01:00:00Z") });
  const b = await buildLocationFirstPhase2Manifest(target, { db: second.db, verifyGoogleAccess: second.verifyGoogleAccess, now: new Date("2026-12-02T02:00:00Z") });
  assert.equal(a.checksum, b.checksum);
  assert.equal(a.manifest.generatedAt, undefined);
});

test("dry-run validates the chosen identity among historical integrations without writes", async () => {
  const f = fixture();
  const result = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  assert.equal(result.manifest.classification, "eligible");
  assert.equal(result.manifest.googleVerification.status, "verified");
  assert.deepEqual(result.manifest.historicalIntegrationIds, ["integration-old-1", "integration-old-2"]);
  assert.equal(result.manifest.preservation.posts, 1);
  assert.equal(f.writes.length, 0);
  assert.equal(JSON.stringify(result).includes("approved-subject"), false);
});

test("dry-run blocks foreign locations, mismatched bindings, and unavailable read-only Google verification", async () => {
  for (const options of [
    { location: { user_id: "foreign-user" }, expected: "foreign_location" },
    { location: { integration_id: "integration-old-1" }, expected: "integration_mismatch" },
    { google: "read_only_token_unavailable", expected: "google_verification_blocked" },
  ]) {
    const f = fixture(options);
    const result = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
    assert.equal(result.manifest.classification, "blocked");
    assert.ok(result.manifest.blockers.some((item) => item.code === options.expected));
    assert.equal(f.writes.length, 0);
  }
});

test("an exact existing selection is already migrated and apply does not increment its version", async () => {
  const preference = {
    user_id: target.userId,
    integration_id: target.integrationId,
    provider_subject: "approved-subject",
    provider_account_name: target.providerAccountName,
    validated_at: new Date("2026-12-02T00:00:00Z"),
    version: 7,
  };
  const f = fixture({ preference });
  const dryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  assert.equal(dryRun.manifest.classification, "already_migrated");
  const applied = await applyLocationFirstPhase2Migration(target, dryRun.checksum, {
    db: f.db,
    verifyGoogleAccess: f.verifyGoogleAccess,
  });
  assert.equal(applied.status, "already_migrated");
  assert.equal(f.collections.google_user_preferences.snapshot()[0].version, 7);
  assert.equal(f.writes.length, 0);
});

test("an exact legacy selection without validation evidence is upgraded once through CAS", async () => {
  const preference = {
    user_id: target.userId,
    integration_id: target.integrationId,
    provider_subject: "approved-subject",
    provider_account_name: target.providerAccountName,
    version: 3,
  };
  const f = fixture({ preference });
  const dryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  assert.equal(dryRun.manifest.classification, "eligible");
  assert.equal(dryRun.manifest.existingSelection.targetMatch, true);
  assert.equal(dryRun.manifest.existingSelection.validated, false);
  const first = await applyLocationFirstPhase2Migration(target, dryRun.checksum, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  assert.equal(first.status, "applied");
  assert.equal(f.collections.google_user_preferences.snapshot()[0].version, 4);
  const nextDryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  const second = await applyLocationFirstPhase2Migration(target, nextDryRun.checksum, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  assert.equal(second.status, "already_migrated");
  assert.equal(f.collections.google_user_preferences.snapshot()[0].version, 4);
});

test("an existing preference without a valid version blocks migration", async () => {
  const f = fixture({ preference: {
    user_id: target.userId,
    integration_id: target.integrationId,
    provider_subject: "approved-subject",
    provider_account_name: target.providerAccountName,
  } });
  const dryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  assert.equal(dryRun.manifest.classification, "blocked");
  assert.ok(dryRun.manifest.blockers.some((item) => item.code === "selection_version_invalid"));
});

test("a conflicting existing selection is blocked", async () => {
  const f = fixture({ preference: {
    user_id: target.userId,
    integration_id: "integration-old-1",
    provider_subject: "old-subject-1",
    provider_account_name: "accounts/999",
    version: 2,
  } });
  const dryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  assert.equal(dryRun.manifest.classification, "blocked");
  assert.ok(dryRun.manifest.blockers.some((item) => item.code === "selection_conflict"));
});

test("apply rejects manifest drift before writing", async () => {
  const f = fixture();
  const dryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  f.collections.locations.snapshot()[0];
  const driftedTarget = { ...target, providerAccountName: "accounts/999" };
  await assert.rejects(
    applyLocationFirstPhase2Migration(driftedTarget, dryRun.checksum, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess }),
    (error) => error.code === "migration_manifest_stale",
  );
  assert.equal(f.writes.length, 0);
});

test("apply creates only the canonical preference and preserves legacy collections", async () => {
  const f = fixture();
  const before = Object.fromEntries(Object.entries(f.collections).map(([name, collection]) => [name, collection.snapshot()]));
  const dryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  const result = await applyLocationFirstPhase2Migration(target, dryRun.checksum, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  assert.equal(result.status, "applied");
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].operation, "insertOne");
  assert.equal(f.collections.google_user_preferences.snapshot()[0].version, 1);
  for (const name of Object.keys(before).filter((name) => name !== "google_user_preferences")) {
    assert.deepEqual(f.collections[name].snapshot(), before[name], name);
  }
});

test("concurrent exact apply is deterministic and does not overwrite the winner", async () => {
  const f = fixture();
  const dryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  const [first, second] = await Promise.all([
    applyLocationFirstPhase2Migration(target, dryRun.checksum, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess }),
    applyLocationFirstPhase2Migration(target, dryRun.checksum, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess }),
  ]);
  assert.deepEqual(new Set([first.status, second.status]), new Set(["applied", "already_migrated"]));
  assert.equal(f.collections.google_user_preferences.snapshot().length, 1);
  assert.equal(f.collections.google_user_preferences.snapshot()[0].version, 1);
});

test("apply reports a version conflict when another writer selects a different identity", async () => {
  const f = fixture();
  const dryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  await assert.rejects(applyLocationFirstPhase2Migration(target, dryRun.checksum, {
    db: f.db,
    verifyGoogleAccess: f.verifyGoogleAccess,
    saveSelection: async () => { throw Object.assign(new Error("stale"), { code: "selection_version_conflict" }); },
  }), (error) => error.code === "selection_version_conflict");
  assert.equal(f.collections.google_user_preferences.snapshot().length, 0);
});

test("apply normalizes a concurrent existing-selection precondition into a version conflict", async () => {
  const f = fixture();
  const dryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  await assert.rejects(applyLocationFirstPhase2Migration(target, dryRun.checksum, {
    db: f.db,
    verifyGoogleAccess: f.verifyGoogleAccess,
    saveSelection: async () => { throw Object.assign(new Error("expectedVersion required"), { code: "selection_version_required" }); },
  }), (error) => error.code === "selection_version_conflict");
});

test("apply resumes safely when the exact selection was persisted before an interruption", async () => {
  const f = fixture();
  const dryRun = await buildLocationFirstPhase2Manifest(target, { db: f.db, verifyGoogleAccess: f.verifyGoogleAccess });
  const result = await applyLocationFirstPhase2Migration(target, dryRun.checksum, {
    db: f.db,
    verifyGoogleAccess: f.verifyGoogleAccess,
    saveSelection: async (options) => {
      await f.collections.google_user_preferences.insertOne({
        user_id: options.userId,
        integration_id: options.integration.id,
        provider_subject: options.integration.provider_subject,
        provider_account_name: options.providerAccountName,
        validated_at: options.now,
        version: 1,
      });
      throw Object.assign(new Error("connection interrupted after write"), { code: "selection_version_conflict" });
    },
  });
  assert.equal(result.status, "already_migrated");
  assert.equal(f.collections.google_user_preferences.snapshot()[0].version, 1);
});

test("checksumManifest changes when relevant observed state changes", () => {
  assert.notEqual(checksumManifest({ version: 1 }), checksumManifest({ version: 2 }));
});
