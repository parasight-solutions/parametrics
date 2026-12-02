import test from "node:test";
import assert from "node:assert/strict";

import { buildRecurrencePostDocument, insertPlannedPost } from "./recurrencePlanning.js";
import { planForRule } from "./recurrencePlanner.js";

test("the enabled planner blocks missing profiles and preserves the existing occurrence on rerun", async () => {
  const rule = { id: "rule", user_id: "user", location_id: "location", timeZone: "UTC",
    timezone: "UTC", frequency: "daily", mode: "auto" };
  const location = { id: "location", user_id: "user", organization_id: "org", client_id: "client",
    integration_id: "integration", provider_account_name: "accounts/1", provider_location_name: "locations/2" };
  let profiles = [];
  const documents = new Map();
  let enqueued = 0;
  const collections = {
    posts: { async updateOne({ recurrence_key }, { $setOnInsert }) {
      if (documents.has(recurrence_key)) return { upsertedCount: 0 };
      documents.set(recurrence_key, $setOnInsert);
      return { upsertedCount: 1 };
    } },
    recurrence_rules: { updateOne: async () => {} },
    location_ai_profiles: { find: () => ({ limit: () => ({ toArray: async () => profiles }) }) },
  };
  const dependencies = {
    ensureIndexes: async () => {}, getCollection: async (name) => collections[name],
    requireAccess: async () => ({ location }), enqueue: async () => { enqueued += 1; },
    now: new Date("2026-12-02T06:00:00Z"), env: { LOCATION_FIRST_AI_RECURRENCE_ENABLED: "true" },
  };
  assert.deepEqual(await planForRule(rule, dependencies), { planned: 0, error: "location_ai_profile_missing" });
  profiles = [{ user_id: "user", location_id: "location", schema_version: 1 }];
  assert.equal((await planForRule(rule, dependencies)).planned, 1);
  const planned = documents.get("rule:2026-12-02:1");
  assert.equal(planned.auto_publish_at.toISOString(), "2026-12-02T14:00:00.000Z");
  assert.equal((await planForRule(rule, dependencies)).planned, 0);
  assert.equal(documents.get("rule:2026-12-02:1"), planned);
  assert.equal(enqueued, 1);
});

test("location-first recurrence Post preserves schedule, identity, and legacy compatibility fields", () => {
  const plannedFor = new Date("2026-12-03T12:00:00.000Z");
  const now = new Date("2026-12-02T12:00:00.000Z");
  const doc = buildRecurrencePostDocument({
    id: "post-1",
    now,
    plannedFor,
    recurrenceKey: "rule-1:2026-12-03:1",
    rule: {
      id: "rule-1", user_id: "user-1", location_id: "loc-1", mode: "auto",
      template_summary: "Seed", template_language_code: "en-US",
    },
    location: {
      organization_id: "org-1", client_id: "client-1", integration_id: "integration-1",
      provider_account_name: "accounts/1", provider_location_name: "locations/1",
    },
    legacyOrganizationId: "org-1",
    aiProfile: { schema_version: 1 },
  });
  assert.equal(doc.id, "post-1");
  assert.equal(doc.recurrence_key, "rule-1:2026-12-03:1");
  assert.equal(doc.recurrence_rule_id, "rule-1");
  assert.equal(doc.planned_for, plannedFor);
  assert.equal(doc.auto_publish_at, plannedFor);
  assert.equal(doc.organization_id, "org-1");
  assert.equal(doc.client_id, "client-1");
  assert.equal(doc.ai_org_id, "org-1");
  assert.equal(doc.ai_profile_schema_version, 1);
});

test("duplicate recurrence key does not enqueue another generation job", async () => {
  let enqueued = 0;
  const posts = {
    updateOne: async (filter, update, options) => {
      assert.deepEqual(filter, { recurrence_key: "rule-1:key" });
      assert.equal(options.upsert, true);
      assert.equal(update.$setOnInsert.id, "post-1");
      return { upsertedCount: 0 };
    },
  };
  const inserted = await insertPlannedPost(posts, { id: "post-1", recurrence_key: "rule-1:key" }, {
    enqueue: async () => { enqueued += 1; },
  });
  assert.equal(inserted, false);
  assert.equal(enqueued, 0);
});
