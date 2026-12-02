import test from "node:test";
import assert from "node:assert/strict";

import {
  applyLocationAiProfileMigration,
  buildLocationAiProfileMigrationManifest,
} from "./locationAiProfileMigration.js";

function cursor(rows) {
  return {
    project() { return this; },
    sort() { return this; },
    limit(n) { this.rows = rows.slice(0, n); return this; },
    async toArray() { return this.rows || rows; },
  };
}

function dbFixture({ locations, maps = [], orgs, profiles = [] }) {
  const writes = [];
  const collections = {
    locations: { find: (q) => cursor(locations.filter((row) => (!q.user_id || row.user_id === q.user_id) && (!q.id || row.id === q.id))) },
    location_org_map: { find: (q) => cursor(maps.filter((row) => row.user_id === q.user_id && row.location_id === q.location_id)) },
    orgs: { find: (q) => cursor(orgs.filter((row) => row.id === q.id && row.user_id === q.user_id)) },
    location_ai_profiles: {
      find: (q) => cursor(profiles.filter((row) => row.user_id === q.user_id && row.location_id === q.location_id)),
      async updateOne(filter, update, options) {
        writes.push({ filter, update, options });
        if (profiles.some((row) => row.user_id === filter.user_id && row.location_id === filter.location_id)) return { upsertedCount: 0 };
        profiles.push(update.$setOnInsert);
        return { upsertedCount: 1 };
      },
    },
  };
  return { db: { collection: (name) => collections[name] }, writes, profiles };
}

test("dry-run reports an unambiguous Organization snapshot without writes", async () => {
  const fixture = dbFixture({
    locations: [{ id: "loc-1", user_id: "user-1", organization_id: "org-1" }],
    maps: [{ user_id: "user-1", location_id: "loc-1", organization_id: "org-1" }],
    orgs: [{ id: "org-1", user_id: "user-1", name: "Example", onboarding: { tone: "warm" } }],
  });
  const result = await buildLocationAiProfileMigrationManifest({ userId: "user-1" }, { db: fixture.db, now: new Date("2026-12-02T00:00:00Z") });
  assert.equal(result.manifest.summary.eligible, 1);
  assert.equal(result.manifest.entries[0].status, "eligible");
  assert.equal(result.manifest.entries[0].sourceOrganizationId, "org-1");
  assert.equal(fixture.writes.length, 0);
});

test("dry-run reports missing and ambiguous Organization sources", async () => {
  const fixture = dbFixture({
    locations: [
      { id: "loc-missing", user_id: "user-1", organization_id: "org-missing" },
      { id: "loc-conflict", user_id: "user-1", organization_id: "org-1" },
    ],
    maps: [{ user_id: "user-1", location_id: "loc-conflict", organization_id: "org-2" }],
    orgs: [
      { id: "org-1", user_id: "user-1", name: "One" },
      { id: "org-2", user_id: "user-1", name: "Two" },
    ],
  });
  const result = await buildLocationAiProfileMigrationManifest({ userId: "user-1" }, { db: fixture.db });
  assert.deepEqual(result.manifest.entries.map(({ status }) => status), ["source_ambiguous", "source_missing"]);
  assert.equal(result.manifest.summary.blocked, 2);
});

test("duplicate owned location identifiers block profile migration", async () => {
  const location = { id: "loc-1", user_id: "user-1", organization_id: "org-1" };
  const fixture = dbFixture({ locations: [location, { ...location }], orgs: [] });
  const result = await buildLocationAiProfileMigrationManifest({ userId: "user-1" }, { db: fixture.db });
  assert.ok(result.manifest.entries.every(({ status }) => status === "location_ambiguous"));
  await assert.rejects(applyLocationAiProfileMigration({ userId: "user-1" }, result.checksum, { db: fixture.db }),
    { code: "location_ai_profile_migration_blocked" });
  assert.equal(fixture.writes.length, 0);
});

test("apply is idempotent and never overwrites an existing manually modified profile", async () => {
  const manual = {
    user_id: "user-1", location_id: "loc-1", schema_version: 1,
    name: "Manual name", updated_at: new Date("2026-12-02T12:00:00Z"),
  };
  const fixture = dbFixture({
    locations: [
      { id: "loc-1", user_id: "user-1", organization_id: "org-1" },
      { id: "loc-2", user_id: "user-1", organization_id: "org-1" },
    ],
    orgs: [{ id: "org-1", user_id: "user-1", name: "Source" }],
    profiles: [manual],
  });
  const dryRun = await buildLocationAiProfileMigrationManifest({ userId: "user-1" }, { db: fixture.db });
  const first = await applyLocationAiProfileMigration({ userId: "user-1" }, dryRun.checksum, { db: fixture.db });
  assert.deepEqual(first.summary, { inserted: 1, alreadyPresent: 1, conflicts: 0 });
  assert.equal(fixture.profiles.find((row) => row.location_id === "loc-1").name, "Manual name");

  const rerun = await buildLocationAiProfileMigrationManifest({ userId: "user-1" }, { db: fixture.db });
  const second = await applyLocationAiProfileMigration({ userId: "user-1" }, rerun.checksum, { db: fixture.db });
  assert.deepEqual(second.summary, { inserted: 0, alreadyPresent: 2, conflicts: 0 });
});
