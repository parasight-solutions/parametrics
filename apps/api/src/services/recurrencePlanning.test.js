import test from "node:test";
import assert from "node:assert/strict";

import { buildRecurrencePostDocument, insertPlannedPost } from "./recurrencePlanning.js";
import { planForRule } from "./recurrencePlanner.js";
import { calculateRecurrenceSchedule } from "./recurrenceSchedule.js";
import { checkRecurringPublication, materializeRecurrenceSlots, previewRecurrence, recurrenceWorkIsCurrent, supersedeOldRecurrencePosts, tickScheduledRecurrence } from "./scheduledRecurrence.js";

const datedRule = {
  id: "dated-rule", user_id: "user", location_id: "location", enabled: true, schedule_revision: 2,
  start_date: "2026-12-04", end_date: "2026-12-04", window_start: "10:00", window_end: "18:00",
  timezone: "Asia/Kolkata", frequency: "daily", count: 3, mode: "auto",
};

test("recurrence cutover skips overlapping wall-clock slots after an earlier publication", () => {
  const rule = {
    ...datedRule, end_date: "2026-12-05",
    timezone_resume_at: new Date("2026-12-04T23:00:00Z"),
  };
  assert.deepEqual(calculateRecurrenceSchedule(rule).map(({ date }) => date), Array(3).fill("2026-12-05"));
});

test("a queued recurring post cannot use a stale profile timezone or stale rule revision", async () => {
  const post = {
    id: "post", user_id: "user", location_id: "location", recurrence_rule_id: datedRule.id,
    recurrence_revision: 2, recurrence_timezone: "Asia/Kolkata", planned_for: new Date("2026-12-04T04:30:00Z"),
  };
  const now = new Date("2026-12-04T04:30:00Z");
  const rules = { findOne: async ({ schedule_revision }) => schedule_revision === 2 ? datedRule : null };
  assert.equal(await recurrenceWorkIsCurrent(post, now, rules, async () => "Asia/Kolkata"), true);
  assert.equal(await recurrenceWorkIsCurrent(post, now, rules, async () => "America/New_York"), false);
  assert.equal(await recurrenceWorkIsCurrent({ ...post, recurrence_revision: 1 }, now, rules, async () => "Asia/Kolkata"), false);
});

test("calendar slots are inclusive, deterministic and fit partial periods", () => {
  const slots = calculateRecurrenceSchedule(datedRule);
  assert.deepEqual(slots.map(({ plannedFor }) => plannedFor.toISOString()), [
    "2026-12-04T04:30:00.000Z", "2026-12-04T08:30:00.000Z", "2026-12-04T12:30:00.000Z",
  ]);
  const weekly = calculateRecurrenceSchedule({
    ...datedRule, frequency: "weekly", count: 5, start_date: "2026-11-01", end_date: "2026-12-31",
    window_start: "12:00", window_end: "18:00",
  });
  assert.equal(weekly.length, 50);
  assert.equal(weekly.filter(({ date }) => date === "2026-11-01").length, 5);
  assert.ok(weekly.every(({ date }) => date >= "2026-11-01" && date <= "2026-12-31"));
  const monthly = calculateRecurrenceSchedule({ ...datedRule, frequency: "monthly", start_date: "2026-11-28" });
  assert.equal(monthly.length, 6);
  assert.equal(calculateRecurrenceSchedule({ ...datedRule, frequency: "yearly" }).length, 3);
});

test("invalid dates, excessive ranges and impossible spacing fail validation", () => {
  for (const patch of [
    { start_date: "2026-02-30" }, { end_date: "2027-12-06" }, { end_date: "2026-12-01" },
    { window_end: "10:29" }, { timezone: "Invalid/Zone" },
  ]) assert.throws(() => calculateRecurrenceSchedule({ ...datedRule, ...patch }), { code: "invalid_recurrence_schedule" });
});

test("DST gaps are skipped and repeated wall times are used once at the earlier instant", () => {
  const transition = { ...datedRule, timezone: "America/New_York", window_start: "01:00", window_end: "03:00" };
  const spring = calculateRecurrenceSchedule({ ...transition, start_date: "2026-03-08", end_date: "2026-03-08" });
  assert.deepEqual(spring.map(({ plannedFor }) => plannedFor.toISOString()), [
    "2026-03-08T06:00:00.000Z", "2026-03-08T06:30:00.000Z", "2026-03-08T07:00:00.000Z",
  ]);
  const fall = calculateRecurrenceSchedule({ ...transition, start_date: "2026-11-01", end_date: "2026-11-01", count: 5 });
  assert.equal(fall[0].plannedFor.toISOString(), "2026-11-01T05:00:00.000Z");
  assert.equal(fall[1].plannedFor.toISOString(), "2026-11-01T05:30:00.000Z");
  assert.ok(fall.every(({ plannedFor }) => !plannedFor.toISOString().startsWith("2026-11-01T06:")));
});

test("the backend tick materializes only nearby slots and a repeated tick cannot duplicate them", async () => {
  const rule = { ...datedRule, next_slot_at: new Date("2026-12-04T04:30Z") };
  const now = new Date("2026-12-04T04:05Z");
  const stored = new Map();
  const jobs = new Set();
  const rules = {
    find: ({ next_slot_at }) => ({ sort: () => ({ limit: () => ({
      toArray: async () => rule.next_slot_at <= next_slot_at.$lte ? [{ ...rule }] : [],
    }) }) }),
    findOne: async ({ schedule_revision }) => schedule_revision === rule.schedule_revision && rule.enabled ? { ...rule } : null,
    updateOne: async (_query, { $set }) => Object.assign(rule, $set),
  };
  const posts = {
    find: ({ user_id, location_id, planned_for }) => ({ toArray: async () =>
      [...stored.values()].filter((post) => post.user_id === user_id && post.location_id === location_id &&
        planned_for.$in.some((time) => time.getTime() === post.planned_for.getTime())) }),
    updateOne: async ({ recurrence_key }, { $setOnInsert }) => {
      if (stored.has(recurrence_key)) return { matchedCount: 1 };
      stored.set(recurrence_key, $setOnInsert);
      return { upsertedCount: 1 };
    },
  };
  const location = { id: "location", user_id: "user" };
  const deps = { now, env: {}, getCollection: async (name) => name === "posts" ? posts : rules,
    requireAccess: async () => ({ location }), enqueue: async (id) => jobs.add(id) };
  const before = await previewRecurrence(rule, posts, now);
  assert.equal(before.today.scheduledCount, 3);
  assert.equal(stored.size, 0);
  await tickScheduledRecurrence(deps);
  await tickScheduledRecurrence(deps);
  assert.equal(stored.size, 1);
  assert.equal(jobs.size, 1);
  const [post] = stored.values();
  assert.deepEqual(post.planned_for, before.nextSlot.plannedFor);
  assert.equal(post.ai_status, "pending");
  assert.equal(rule.next_slot_at.toISOString(), "2026-12-04T08:30:00.000Z");
  const slots = calculateRecurrenceSchedule(rule).slice(0, 1);
  await Promise.all([0, 1].map(() => materializeRecurrenceSlots({ rule, location, slots, now, rules, posts, enqueue: deps.enqueue })));
  assert.equal(stored.size, 1);
});

test("dated posts cannot publish early, after a revision change or outside late grace", async () => {
  const planned = calculateRecurrenceSchedule(datedRule)[0].plannedFor;
  const post = { id: "p", user_id: "user", location_id: "location", status: "queued",
    recurrence_rule_id: datedRule.id, recurrence_revision: 2, recurrence_mode: "auto",
    summary: "Generated", ai_status: "done", planned_for: planned, scheduled_at: planned };
  const updates = [];
  const posts = { updateOne: async (filter, patch) => updates.push({ filter, patch }) };
  const active = { findOne: async () => datedRule };
  assert.equal(await checkRecurringPublication(posts, post, new Date(planned - 1), active), false);
  assert.equal(await checkRecurringPublication(posts, post, new Date(planned.getTime() + 60_000), active), true);
  assert.equal(await checkRecurringPublication(posts, post, new Date(planned.getTime() + 601_000), active), false);
  assert.equal(await checkRecurringPublication(posts, post, planned, { findOne: async () => null }), false);
  assert.equal(updates.length, 2);
  assert.equal(updates[0].patch.$set.status, "draft");
  assert.equal(await checkRecurringPublication(posts, { ...post, recurrence_user_edited_at: planned }, planned,
    { findOne: async () => assert.fail("manual edits are governed by the Posts workflow") }), true);
});

test("queue recovery reuses a pending draft; stale materialization dispatches no generation", async () => {
  const now = new Date("2026-12-04T04:00Z");
  const slots = calculateRecurrenceSchedule(datedRule).slice(0, 1);
  const location = { id: "location" };
  let saved;
  let active = true;
  const rules = { findOne: async () => active ? datedRule : null };
  const posts = {
    find: () => ({ toArray: async () => saved ? [saved] : [] }),
    updateOne: async (_query, { $setOnInsert }) => { saved = $setOnInsert; return { upsertedCount: 1 }; },
    updateMany: async (_query, { $set }) => Object.assign(saved, $set),
  };
  const input = { rule: datedRule, location, slots, now, rules, posts };
  const unavailable = await materializeRecurrenceSlots({ ...input, enqueue: async () => { throw new Error("Redis unavailable"); } });
  assert.equal(unavailable.pending, 1);
  const originalId = saved.id;
  const recovered = await materializeRecurrenceSlots({ ...input, enqueue: async (id) => assert.equal(id, originalId) });
  assert.equal(recovered.created, 0);
  assert.equal(recovered.queued, 1);
  saved = null;
  posts.updateOne = async (_query, { $setOnInsert }) => {
    active = false;
    saved = $setOnInsert;
    return { upsertedCount: 1 };
  };
  const stale = await materializeRecurrenceSlots({ ...input, enqueue: async () => assert.fail("stale slot must not enqueue") });
  assert.equal(stale.queued, 0);
  assert.equal(saved.ai_error, "recurrence_slot_inactive");
});

test("rule reconciliation scopes cleanup to older, unpublished, system-managed posts", async () => {
  const calls = [];
  await supersedeOldRecurrencePosts({ updateMany: async (...args) => calls.push(args) }, datedRule, new Date());
  assert.equal(calls.length, 2);
  for (const [filter, update] of calls) {
    assert.equal(filter.user_id, "user");
    assert.equal(filter.location_id, "location");
    assert.equal(filter.recurrence_user_edited_at, null);
    assert.equal(filter.provider_post_name, null);
    assert.deepEqual(filter.$or, [{ recurrence_revision: { $lt: 2 } }, { recurrence_revision: null }]);
    assert.ok(!filter.status.$in.some((status) => ["published", "publishing", "deleting"].includes(status)));
    assert.equal(update.$set.scheduled_at, null);
  }
});

function plannerFixture({ missingProfile = false, binding = {}, insert, enqueue, now = "2026-12-02T06:00:00Z" } = {}) {
  const rule = { id: "rule", user_id: "user", location_id: "location", timeZone: "UTC",
    timezone: "UTC", frequency: "daily", mode: "auto" };
  const location = { id: "location", user_id: "user", organization_id: "org", client_id: "client",
    integration_id: "integration", provider_account_name: "accounts/1", provider_location_name: "locations/2", ...binding };
  const profiles = missingProfile ? [] : [{ user_id: "user", location_id: "location", schema_version: 1, timezone: "UTC" }];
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
