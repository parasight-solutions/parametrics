import assert from "node:assert/strict";
import test from "node:test";

import { runLocationFirstAudit } from "./locationFirstAudit.js";

function fakeDb(seed) {
  let writes = 0;
  return {
    collection(name) {
      return {
        find: () => ({ toArray: async () => (seed[name] || []).map((row) => ({ ...row })) }),
        updateOne: async () => { writes++; },
        insertOne: async () => { writes++; },
      };
    },
    writes: () => writes,
  };
}

test("location-first audit detects ownership, identity, binding, report and AI conflicts without writes", async () => {
  const db = fakeDb({
    locations: [
      { id: "loc-good", user_id: "u1", provider: "google", integration_id: "i1", provider_account_name: "accounts/1", provider_location_name: "locations/1", organization_id: "o1", client_id: "c1" },
      { id: "loc-orphan", provider: "google", provider_location_name: "locations/2" },
      { id: "loc-dup", user_id: "u1", provider: "google", integration_id: "missing", provider_account_name: "accounts/1", provider_location_name: "locations/1", organization_id: "missing-org" },
    ],
    integrations: [
      { id: "i1", user_id: "u1", provider: "google", provider_subject: "sub1", secrets_json: "must-not-leak" },
      { id: "i2", user_id: "u1", provider: "google", provider_subject: "sub2", access_token: "must-not-leak" },
      { id: "i3", user_id: "u2", provider: "google" },
    ],
    posts: [{ id: "p1", user_id: "other", location_id: "loc-good" }],
    reviews: [{ id: "r1", user_id: "u1", location_id: "missing" }],
    recurrence_rules: [{ id: "rr1", user_id: "u1", location_id: "loc-good" }],
    reports: [{ id: "rep1", organization_id: "o1" }],
    report_runs: [{ id: "run1", organization_id: "o1", storage_key: "private/path" }],
    orgs: [{ id: "o1", user_id: "u1" }],
    google_user_preferences: [{ user_id: "u1", integration_id: "i2", provider_subject: "sub2", provider_account_name: "accounts/9" }],
  });

  const first = await runLocationFirstAudit(db);
  const second = await runLocationFirstAudit(db);
  assert.deepEqual(second, first);
  assert.equal(db.writes(), 0);
  assert.ok(first.summary.scanned > 0);
  assert.ok(first.summary.conflicted > 0);
  assert.ok(first.summary.orphaned > 0);
  assert.deepEqual(first.details.duplicateProviderLocations[0].locationIds.sort(), ["loc-dup", "loc-good"]);
  assert.equal(JSON.stringify(first).includes("must-not-leak"), false);
  assert.equal(JSON.stringify(first).includes("private/path"), false);
});
