import test from "node:test";
import assert from "node:assert/strict";

import { buildRecurrencePostDocument, insertPlannedPost } from "./recurrencePlanning.js";
import { planForRule } from "./recurrencePlanner.js";

function plannerFixture({ missingProfile = false, binding = {}, insert, enqueue, now = "2026-12-02T06:00:00Z" } = {}) {
  const rule = { id: "rule", user_id: "user", location_id: "location", timeZone: "UTC",
    timezone: "UTC", frequency: "daily", mode: "auto" };
  const location = { id: "location", user_id: "user", organization_id: "org", client_id: "client",
    integration_id: "integration", provider_account_name: "accounts/1", provider_location_name: "locations/2", ...binding };
  const profiles = missingProfile ? [] : [{ user_id: "user", location_id: "location", schema_version: 1 }];
  const documents = new Map();
  const queued = [];
  const state = {};
  const collections = {
    posts: { async updateOne({ recurrence_key }, { $setOnInsert }) {
      await insert?.(recurrence_key);
      if (documents.has(recurrence_key)) return { upsertedCount: 0, matchedCount: 1 };
      documents.set(recurrence_key, $setOnInsert);
      return { upsertedCount: 1 };
    } },
    recurrence_rules: { updateOne: async (scope, { $set }) => {
      assert.deepEqual(scope, { id: "rule", user_id: "user", location_id: "location" });
      Object.assign(state, $set);
    } },
    location_ai_profiles: { find: () => ({ limit: () => ({ toArray: async () => profiles }) }) },
  };
  const dependencies = {
    ensureIndexes: async () => {}, getCollection: async (name) => collections[name],
    requireAccess: async () => ({ location }), enqueue: async (id) => {
      await enqueue?.(id);
      queued.push(id);
    },
    now: new Date(now), env: { RECURRENCE_PLAN_HORIZON_DAYS: "1" },
    logger: { error() {}, warn() {} }, dispatchTimeoutMs: 50,
  };
  return { plan: (options) => planForRule({ ...rule, ...options }, dependencies), documents, queued, state };
}

test("daily count 3 plans three posts and a repeat keeps the same keys and queue jobs", async () => {
  const { plan, documents, queued } = plannerFixture();
  const first = await plan({ count: 3 });
  assert.equal(first.planned, 3);
  assert.equal(first.eligibleSlots, 3);
  assert.equal(first.queued, 3);
  const planned = documents.get("rule:2026-12-02:1");
  assert.equal(planned.auto_publish_at.toISOString(), "2026-12-02T10:00:00.000Z");
  const second = await plan({ count: 3 });
  assert.equal(second.planned, 0);
  assert.equal(second.reason, "recurrence_slots_already_planned");
  assert.equal(second.alreadyPlanned, 3);
  assert.equal(documents.get("rule:2026-12-02:1"), planned);
  assert.equal(queued.length, 3);
});

test("elapsed slots differ from a horizon without slots, and ordinary no-ops resolve normally", async () => {
  const { plan, state } = plannerFixture({ now: "2026-12-02T17:58:00Z" });
  const daily = await plan({ count: 3 });
  assert.equal(daily.reason, "recurrence_no_future_slots");
  assert.equal(daily.elapsedSlots, 3);
  assert.equal(daily.eligibleSlots, 0);
  for (const frequency of ["weekly", "monthly", "yearly"]) {
    const result = await plan({ frequency });
    assert.equal(result.reason, "recurrence_no_slots_in_horizon");
    assert.equal(result.elapsedSlots, 0);
  }
  assert.equal(state.last_error, undefined);
});

test("missing profile and location binding have distinct results", async () => {
  assert.deepEqual(await plannerFixture({ missingProfile: true }).plan(), { planned: 0, reason: "location_ai_profile_missing" });
  assert.deepEqual(await plannerFixture({ binding: { integration_id: null } }).plan(), { planned: 0, reason: "location_not_bound" });
  assert.deepEqual(await plannerFixture().plan({ timezone: "Invalid/Zone" }), { planned: 0, reason: "recurrence_invalid_configuration" });
});

test("partial availability and concurrent plans cannot duplicate posts or generation jobs", async () => {
  const { plan, documents, queued } = plannerFixture();
  const key = "rule:2026-12-02:1";
  documents.set(key, { id: "already-planned" });
  const [first, second] = await Promise.all([plan({ count: 3 }), plan({ count: 3 })]);
  assert.equal(first.planned + second.planned, 2);
  assert.equal(first.alreadyPlanned + second.alreadyPlanned, 4);
  assert.equal(documents.get(key).id, "already-planned");
  assert.equal(queued.length, 2);
  assert.equal(new Set(queued).size, queued.length);
});

test("only recurrence-key duplicate errors count as already planned", async () => {
  const { plan, state } = plannerFixture({
    insert: async (key) => {
      throw Object.assign(new Error("duplicate"), { code: 11000,
        keyPattern: key.endsWith(":1") ? { recurrence_key: 1 } : { id: 1 },
      });
    },
  });
  const result = await plan({ count: 3 });
  assert.equal(result.planned, 0);
  assert.equal(result.alreadyPlanned, 1);
  assert.equal(result.failedSlots, 2);
  assert.equal(result.reason, "recurrence_planning_failed");
  assert.equal(state.last_error, result.reason);
});

test("dispatch failures and unconfirmed jobs preserve pending drafts for worker recovery", async () => {
  const { plan, documents, queued, state } = plannerFixture({ enqueue: async () => { throw new Error("Redis unavailable"); } });
  const result = await plan();
  assert.equal(result.planned, 1);
  assert.equal(result.queued, 0);
  assert.equal(result.pendingGeneration, 1);
  assert.equal(result.reason, "recurrence_generation_pending");
  const [post] = documents.values();
  assert.equal(post.status, "draft");
  assert.equal(post.ai_status, "pending");
  assert.ok(post.planned_for instanceof Date);
  assert.equal((await plan()).reason, "recurrence_slots_already_planned");
  assert.equal(state.last_error, "recurrence_generation_pending");
  assert.equal(queued.length, 0);

  const slow = plannerFixture({ enqueue: () => new Promise(() => {}) });
  assert.equal((await slow.plan()).pendingGeneration, 1);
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

test("an existing recurrence key is a matched upsert", async () => {
  const posts = {
    updateOne: async (filter, update, options) => {
      assert.deepEqual(filter, { recurrence_key: "rule-1:key" });
      assert.equal(options.upsert, true);
      assert.equal(update.$setOnInsert.id, "post-1");
      return { upsertedCount: 0, matchedCount: 1 };
    },
  };
  const inserted = await insertPlannedPost(posts, { id: "post-1", recurrence_key: "rule-1:key" });
  assert.equal(inserted, false);
});
