import assert from "node:assert/strict";
import test from "node:test";
import { locationAiProfileHandler, parseLocationAiProfilePatch, planNowHandler, recurringPostsHandler, saveRecurrenceRule, scheduleAction } from "./recurrence.js";

const baseRule = {
  id: "rule", user_id: "owner", location_id: "loc", schedule_revision: 3,
  enabled: true, mode: "auto", timezone: "UTC", frequency: "daily", count: 2,
  start_date: "2026-12-04", end_date: "2026-12-06", window_start: "10:00", window_end: "18:00",
  template_summary: "Instructions", ai_image_enabled: false,
  next_slot_at: new Date("2026-12-05T10:00Z"), updated_at: new Date("2026-12-03T10:00Z"),
  last_planned_at: new Date("2026-12-04T09:30Z"), last_error: "generation_pending",
};
const saveBody = {
  expectedRevision: 3, enabled: true, mode: "auto", timezone: "UTC", frequency: "daily", count: 2,
  startDate: baseRule.start_date, endDate: baseRule.end_date,
  windowStart: "10:00", windowEnd: "18:00", template: { summary: "Instructions" },
};
const timezoneDeps = {
  readTimezone: async () => "UTC",
  createFence: () => ({ check: async () => {}, commit: (work) => work() }),
};

function ruleSaveFixture(initial = baseRule, beforeNoOpRead) {
  let stored = initial && structuredClone(initial);
  let writes = 0;
  let reconciliations = 0;
  const scheduledAt = new Date("2026-12-04T10:00Z");
  const posts = [
    { status: "scheduled", scheduled_at: scheduledAt, summary: "Generated content", recurrence_superseded_at: null },
    { status: "published", provider_post_name: "public-post", summary: "Published content" },
    { status: "draft", recurrence_user_edited_at: scheduledAt, summary: "My own draft" },
  ].map((post) => ({ ...post, user_id: "owner", location_id: "loc", recurrence_rule_id: "rule", recurrence_revision: 3, ai_status: "done" }));
  const matchesRevision = (query) => stored && stored.user_id === query.user_id && stored.location_id === query.location_id &&
    (!Object.hasOwn(query, "schedule_revision") || (stored.id === query.id && (stored.schedule_revision ?? null) === query.schedule_revision));
  const rules = {
    async findOne(query) {
      if (Object.hasOwn(query, "schedule_revision")) beforeNoOpRead?.(stored);
      return matchesRevision(query) ? structuredClone(stored) : null;
    },
    async findOneAndUpdate(query, { $set, $setOnInsert }, { upsert, returnDocument, includeResultMetadata }) {
      assert.equal(returnDocument, "after");
      assert.equal(includeResultMetadata, false);
      if (!upsert && !matchesRevision(query)) return null;
      if (upsert && stored) throw Object.assign(new Error("duplicate"), { code: 11000 });
      stored = { ...(upsert ? $setOnInsert : stored), ...$set };
      writes++;
      return structuredClone(stored);
    },
  };
  const postCollection = {
    async updateMany(filter, { $set }) {
      reconciliations++;
      for (const post of posts) {
        if (post.user_id === filter.user_id && post.location_id === filter.location_id &&
            post.recurrence_rule_id === filter.recurrence_rule_id &&
            post.recurrence_revision < filter.$or[0].recurrence_revision.$lt &&
            !post.recurrence_user_edited_at && !post.recurrence_superseded_at && !post.provider_post_name &&
            filter.status.$in.includes(post.status) && (!filter.ai_status || filter.ai_status.$in.includes(post.ai_status))) {
          Object.assign(post, $set);
        }
      }
    },
  };
  const save = async (body = saveBody, now = new Date("2026-12-04T06:00Z")) => {
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await saveRecurrenceRule({ user: { user_id: "owner" }, query: { locationId: "loc" }, body }, res, {
      ...timezoneDeps,
      now, requireAccess: async () => ({ location: { id: "loc", user_id: "owner" } }),
      getCollection: async (name) => name === "recurrence_rules" ? rules : postCollection,
      writeSuccessAudit: async () => {}, writeFailureAudit: async () => {},
    });
    return res;
  };
  return { save, posts, stats: () => ({ writes, reconciliations }) };
}

test("recurrence save tags actionable inputs and leaves revision errors fieldless", async () => {
  const { save, stats } = ruleSaveFixture();
  for (const [patch, code, field] of [
    [{ template: {} }, "bad_request", "template.summary"],
    [{ windowEnd: "invalid" }, "bad_request", "windowEnd"],
    [{ startDate: "2026-13-01" }, "invalid_recurrence_schedule", "startDate"],
    [{ expectedRevision: 2 }, "recurrence_revision_conflict", undefined],
  ]) {
    const response = await save({ ...saveBody, ...patch });
    assert.equal(response.code, field ? 400 : 409);
    assert.equal(response.body.errors[0].code, code);
    assert.equal(response.body.errors[0].field, field);
  }
  assert.deepEqual(stats(), { writes: 0, reconciliations: 0 });
  assert.throws(() => parseLocationAiProfilePatch({ tone: 123 }), { field: "tone" });
  assert.throws(() => parseLocationAiProfilePatch({ keywords: "text" }), { field: "keywords" });
});

test("identical and normalized saves leave generated posts, rule metadata and the cursor untouched", async () => {
  const { save, posts, stats } = ruleSaveFixture();
  const originalPosts = structuredClone(posts);
  for (const body of [
    saveBody,
    { ...saveBody, enabled: "1", mode: " AUTO ", count: "2", timezone: " UTC ",
      template: { summary: " Instructions ", topicType: " standard ", languageCode: "en-US", ctaType: " " } },
  ]) {
    const response = await save(body, new Date("2026-12-07T06:00Z"));
    assert.equal(response.code, 200);
    assert.equal(response.body.data.unchanged, true);
    assert.equal(response.body.data.rule.schedule_revision, 3);
    for (const field of ["updated_at", "next_slot_at", "last_planned_at"]) {
      assert.equal(response.body.data.rule[field], baseRule[field].toISOString());
    }
    assert.equal(response.body.data.rule.last_error, baseRule.last_error);
  }
  assert.deepEqual(posts, originalPosts);
  assert.deepEqual(stats(), { writes: 0, reconciliations: 0 });
});

test("first save creates one revision and disabled rules can be saved unchanged without dates or instructions", async () => {
  const { save, stats } = ruleSaveFixture(null);
  const disabled = { ...saveBody, enabled: false, startDate: null, endDate: null, template: {} };
  const first = await save({ ...disabled, expectedRevision: null });
  assert.equal(first.body.data.rule.schedule_revision, 1);
  assert.equal(first.body.data.unchanged, false);
  const second = await save({ ...disabled, expectedRevision: 1 });
  assert.equal(second.body.data.unchanged, true);
  assert.deepEqual(stats(), { writes: 1, reconciliations: 0 });
  assert.equal((await save({ ...disabled, expectedRevision: 1, startDate: "2026-12-04" })).code, 400);
});

test("each effective schedule, generation and publication change advances the revision once", async () => {
  for (const change of [
    { frequency: "weekly" }, { count: 3 }, { endDate: "2026-12-07" }, { windowEnd: "17:00" },
    { mode: "manual" }, { enabled: false }, { ai_image_enabled: true },
    { template: { summary: " Different instructions " } },
    { template: { ...saveBody.template, imageUrl: "https://example.test/image" } },
    { template: { ...saveBody.template, callToActionUrl: "https://example.test", callToActionType: "LEARN_MORE" } },
    { template: { ...saveBody.template, languageCode: "fr" } },
    { template: { ...saveBody.template, topicType: "EVENT" } },
  ]) {
    const { save, posts, stats } = ruleSaveFixture();
    const preserved = structuredClone(posts.slice(1));
    const response = await save({ ...saveBody, ...change });
    assert.equal(response.code, 200, JSON.stringify(change));
    assert.equal(response.body.data.rule.schedule_revision, 4, JSON.stringify(change));
    assert.equal(response.body.data.unchanged, false);
    assert.equal(posts[0].status, "draft");
    assert.equal(posts[0].scheduled_at, null);
    assert.deepEqual(posts.slice(1), preserved);
    assert.deepEqual(stats(), { writes: 1, reconciliations: 2 });
  }
});

test("stale revisions conflict even if submitted fields match, and only one concurrent edit wins", async () => {
  const { save, stats } = ruleSaveFixture();
  assert.equal((await save({ ...saveBody, expectedRevision: 2 })).body.errors[0].code, "recurrence_revision_conflict");
  const outcomes = await Promise.all([save({ ...saveBody, count: 3 }), save({ ...saveBody, count: 4 })]);
  assert.deepEqual(outcomes.map(({ code }) => code).sort(), [200, 409]);
  assert.equal(outcomes.find(({ code }) => code === 409).body.errors[0].code, "recurrence_revision_conflict");
  assert.deepEqual(stats(), { writes: 1, reconciliations: 2 });
  const raced = ruleSaveFixture(baseRule, (stored) => { stored.schedule_revision++; });
  assert.equal((await raced.save()).body.errors[0].code, "recurrence_revision_conflict");
  assert.deepEqual(raced.stats(), { writes: 0, reconciliations: 0 });
  const first = ruleSaveFixture(null);
  const created = await Promise.all([first.save({ ...saveBody, expectedRevision: null }), first.save({ ...saveBody, expectedRevision: null })]);
  assert.deepEqual(created.map(({ code }) => code).sort(), [200, 409]);
  assert.deepEqual(first.stats(), { writes: 1, reconciliations: 0 });
});

test("revisionless callers remain compatible with no-op saves and request-time CAS", async () => {
  const { save } = ruleSaveFixture();
  const { expectedRevision, ...legacy } = saveBody;
  assert.equal(expectedRevision, 3);
  assert.equal((await save(legacy)).body.data.unchanged, true);
  assert.equal((await save({ ...legacy, count: 3 })).body.data.rule.schedule_revision, 4);
});

test("saving activates the first future slot without creating posts; preview and early generation share the slot", async () => {
  const now = new Date("2026-12-04T06:00Z");
  const location = { id: "loc", user_id: "owner" };
  const request = { user: { user_id: "owner" }, query: { locationId: "loc" }, body: {
    enabled: true, mode: "manual", startDate: "2026-12-04", endDate: "2026-12-05", frequency: "daily",
    count: 1, timezone: "UTC", windowStart: "10:00", windowEnd: "18:00", template: { summary: "Instructions" },
  } };
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  let rule;
  const posts = [];
  const jobs = new Set();
  const rules = {
    findOne: async () => rule,
    findOneAndUpdate: async (scope, { $set }) => {
      assert.deepEqual(scope, { user_id: "owner", location_id: "loc", id: { $exists: false } });
      rule = $set;
      return rule;
    },
  };
  const deps = { ...timezoneDeps, now, requireAccess: async () => ({ location }),
    writeSuccessAudit: async () => {}, writeFailureAudit: async () => {},
    getCollection: async (name) => name === "recurrence_rules" ? rules : {
      find: () => ({ toArray: async () => posts }),
      updateOne: async (_query, { $setOnInsert }) => { posts.push($setOnInsert); return { upsertedCount: 1 }; },
    },
    enqueue: async (id) => jobs.add(id),
  };
  await saveRecurrenceRule(request, res, deps);
  assert.equal(res.code, 200);
  assert.equal(rule.schedule_revision, 1);
  assert.equal(rule.next_slot_at.toISOString(), "2026-12-04T14:00:00.000Z");
  assert.equal(posts.length, 0);
  await scheduleAction({ ...request, method: "GET" }, res, deps);
  assert.equal(res.body.data.today.scheduledCount, 1);
  assert.equal(res.body.data.nextSlot.plannedFor, "2026-12-04T14:00:00.000Z");
  assert.equal(posts.length, 0);
  await scheduleAction({ ...request, method: "POST" }, res, deps);
  assert.equal(res.body.data.queued, 1);
  assert.equal(posts.length, 1);
  assert.equal(jobs.size, 1);
  assert.equal(posts[0].status, "draft");
  assert.equal(posts[0].auto_publish_at, null);
  await scheduleAction({ ...request, method: "POST" }, res, { ...deps, now: new Date("2026-12-04T19:00Z") });
  assert.equal(res.body.errors[0].code, "recurrence_no_future_slots");
  assert.equal(posts.length, 1);
});

test("a recurrence rule cannot override the Location AI Profile timezone", async () => {
  const { save, stats } = ruleSaveFixture();
  const result = await save({ ...saveBody, timezone: "Asia/Dubai" });
  assert.equal(result.code, 409);
  assert.equal(result.body.errors[0].code, "recurrence_timezone_mismatch");
  assert.deepEqual(stats(), { writes: 0, reconciliations: 0 });
});

test("recurring posts count and sort only the authorized location's recurrence records", async () => {
  const docs = [
    { id: "a", planned_for: "2026-12-05", user_id: "owner", location_id: "loc", recurrence_rule_id: "rule" },
    { id: "b", planned_for: "2026-12-05", user_id: "owner", location_id: "loc", recurrence_rule_id: "rule" },
    { id: "newest", planned_for: "2026-12-06", user_id: "owner", location_id: "loc", recurrence_rule_id: "rule" },
    { id: "foreign-location", user_id: "owner", location_id: "other", recurrence_rule_id: "rule" },
    { id: "foreign-user", user_id: "other", location_id: "loc", recurrence_rule_id: "rule" },
    { id: "ordinary", user_id: "owner", location_id: "loc" },
  ];
  let authorized = false;
  const matched = (filter) => {
    assert.equal(authorized, true);
    assert.deepEqual(filter, { user_id: "owner", location_id: "loc", recurrence_rule_id: { $ne: null } });
    return docs.filter((doc) => doc.user_id === filter.user_id && doc.location_id === filter.location_id && doc.recurrence_rule_id != null);
  };
  const deps = {
    requireAccess: async ({ userId, locationId }) => {
      assert.deepEqual([userId, locationId], ["owner", "loc"]);
      authorized = true;
      return { location: { id: "loc", user_id: "owner" } };
    },
    getCollection: async (name) => {
      assert.equal(name, "posts");
      return {
        countDocuments: async (filter) => matched(filter).length,
        find: (filter, options) => {
          assert.deepEqual(options, { projection: { _id: 0 } });
          const rows = matched(filter).sort((a, b) => b.planned_for.localeCompare(a.planned_for) || b.id.localeCompare(a.id));
          return {
            sort: (sort) => {
              assert.deepEqual(sort, { planned_for: -1, id: -1 });
              return { skip: (skip) => ({ limit: (limit) => ({ toArray: async () => rows.slice(skip, skip + limit) }) }) };
            },
          };
        },
      };
    },
  };
  const request = async (params) => {
    authorized = false;
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await recurringPostsHandler({ user: { user_id: "owner" }, query: { locationId: "loc", ...params } }, res, deps);
    assert.equal(res.code, 200);
    return res.body.data;
  };
  const defaults = await request({});
  assert.deepEqual(defaults, { posts: [docs[2], docs[1], docs[0]], page: 1, perPage: 5, total: 3, totalPages: 1 });
  const second = await request({ page: "2", perPage: "2" });
  assert.deepEqual(second, { posts: [docs[0]], page: 2, perPage: 2, total: 3, totalPages: 2 });
  assert.deepEqual((await request({ page: "3", perPage: "2" })).posts, []);
  assert.equal((await request({ perPage: "1000" })).perPage, 100);
});

test("recurring posts reject invalid pagination and deny foreign locations before reading posts", async () => {
  for (const query of [{ page: "0" }, { perPage: ["5"] }, { page: "9007199254740991", perPage: "100" }]) {
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await recurringPostsHandler({ user: { user_id: "owner" }, query: { locationId: "loc", ...query } }, res, {
      requireAccess: async () => assert.fail("invalid pagination must be rejected"),
      getCollection: async () => assert.fail("invalid pagination must not reach posts"),
    });
    assert.equal(res.code, 400);
  }
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  await recurringPostsHandler({ user: { user_id: "owner" }, query: { locationId: "foreign" } }, res, {
    requireAccess: async () => { throw Object.assign(new Error("location not found"), { status: 404, code: "not_found" }); },
    getCollection: async () => assert.fail("must deny before reading or counting posts"),
  });
  assert.equal(res.code, 404);
});

test("profile edits accept business fields and reject invalid schedule timezone", () => {
  assert.deepEqual(parseLocationAiProfilePatch({ user_id: "foreign", location_id: "foreign", tone: " warm ", keywords: [" coffee "] }),
    { "onboarding.tone": "warm", keywords: ["coffee"] });
  assert.throws(() => parseLocationAiProfilePatch({ timezone: "invalid" }), { status: 400 });
});

test("Plan Now maps zero outcomes to actionable errors and returns counts for saved posts", async () => {
  const request = { user: { user_id: "owner" }, query: { locationId: "owned" } };
  const rule = { id: "rule", user_id: "owner", location_id: "owned" };
  const deps = {
    requireAccess: async ({ userId, locationId }) => {
      assert.deepEqual([userId, locationId], ["owner", "owned"]);
      return { location: { id: locationId, user_id: userId } };
    },
    getCollection: async () => ({ findOne: async (scope) => {
      assert.deepEqual(scope, { user_id: "owner", location_id: "owned", enabled: true });
      return rule;
    } }),
    writeSuccessAudit: async () => {},
    writeFailureAudit: async () => {},
  };
  for (const [reason, status] of [
    ["recurrence_slots_already_planned", 409],
    ["recurrence_no_future_slots", 409],
    ["recurrence_no_slots_in_horizon", 409],
    ["location_ai_profile_missing", 409],
    ["recurrence_planning_failed", 503],
  ]) {
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await planNowHandler(request, res, { ...deps, plan: async () => ({ planned: 0, reason }) });
    assert.equal(res.code, status);
    assert.equal(res.body.success, false);
    assert.equal(res.body.errors[0].code, reason);
  }
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  await planNowHandler(request, res, { ...deps, plan: async (selected) => {
    assert.equal(selected, rule);
    return { planned: 2, queued: 1, pendingGeneration: 1, reason: "recurrence_generation_pending" };
  } });
  assert.equal(res.code, 200);
  assert.equal(res.body.data.planned, 2);
  assert.match(res.body.message, /still pending/);

  await planNowHandler(request, res, {
    ...deps,
    requireAccess: async () => {
      throw Object.assign(new Error("location provider binding is invalid"), { status: 409, code: "invalid_provider_binding" });
    },
    getCollection: async () => assert.fail("must authorize before reading rules"),
  });
  assert.equal(res.code, 409);
  assert.equal(res.body.errors[0].code, "invalid_provider_binding");
});

test("profile writes use authorized location scope and keep other settings intact", async () => {
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  const profile = { name: "Business" };
  await locationAiProfileHandler({
    method: "PUT", user: { user_id: "owner" }, query: { locationId: "owned" }, body: { name: "Business", user_id: "foreign" },
  }, res, {
    env: { LOCATION_FIRST_AI_RECURRENCE_ENABLED: "true" },
    requireAccess: async ({ userId, locationId }) => {
      assert.deepEqual([userId, locationId], ["owner", "owned"]);
      return { location: { id: locationId } };
    },
    getCollection: async () => ({
      find: () => ({ limit: () => ({ toArray: async () => [{ schema_version: 1 }] }) }),
      updateOne: async (filter, { $set }) => {
        assert.deepEqual(filter, { user_id: "owner", location_id: "owned", schema_version: 1 });
        assert.deepEqual(Object.keys($set).sort(), ["name", "updated_at"]);
      },
      findOne: async () => profile,
    }),
  });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.data, { profile, timezone: null });
});

test("a confirmed timezone change revises future recurrence in the same session and leaves one-off and unsafe posts alone", async () => {
  const scope = { user_id: "owner", location_id: "loc" };
  const session = {};
  const now = new Date("2026-12-04T05:00:00Z");
  const profile = { ...scope, schema_version: 1, timezone: "UTC" };
  const rule = { ...baseRule };
  const posts = [
    { ...scope, id: "one-off", status: "scheduled", scheduled_at: new Date("2026-12-05T10:00:00Z") },
    ...["scheduled", "failed", "published"].map((status) => ({
      ...scope, status, recurrence_rule_id: rule.id, recurrence_revision: rule.schedule_revision, ai_status: "done",
      scheduled_at: new Date("2026-12-05T10:00:00Z"), planned_for: new Date("2026-12-05T10:00:00Z"),
    })),
  ];
  const preserved = structuredClone([posts[0], posts[2], posts[3]]);
  const collections = {
    location_ai_profiles: {
      find: () => ({ limit: () => ({ toArray: async () => [profile] }) }),
      findOne: async () => profile,
      updateOne: async (_, { $set }, options) => { assert.equal(options.session, session); Object.assign(profile, $set); },
    },
    recurrence_rules: {
      findOne: async (filter, options) => { assert.deepEqual(filter, scope); assert.equal(options.session, session); return rule; },
      updateOne: async (filter, { $set }, options) => {
        assert.equal(filter.schedule_revision, 3);
        assert.equal(options.session, session);
        Object.assign(rule, $set);
        return { matchedCount: 1 };
      },
    },
    posts: {
      findOne: async () => null,
      updateMany: async (filter, { $set }, options) => {
        assert.equal(options.session, session);
        assert.deepEqual(filter.planned_for, { $gt: now });
        assert.equal(filter.publish_dispatch, null);
        assert.equal(filter.paused_reason.$ne, "google_publish_uncertain");
        for (const post of posts) {
          if (post.recurrence_rule_id === filter.recurrence_rule_id && filter.status.$in.includes(post.status) &&
              post.planned_for > now && (!filter.ai_status || filter.ai_status.$in.includes(post.ai_status))) Object.assign(post, $set);
        }
      },
    },
  };
  const execute = async (body) => {
    const res = { status(code) { this.code = code; return this; }, json(data) { this.body = data; } };
    await locationAiProfileHandler({ method: "PUT", user: { user_id: "owner" }, query: { locationId: "loc" }, body }, res, {
      now, requireAccess: async () => ({ location: { id: "loc", user_id: "owner" } }),
      getCollection: async (name) => collections[name],
      createFence: (_, options) => {
        assert.equal(options.requireTransaction, true);
        return { commit: (work) => work(session) };
      },
    });
    return res;
  };
  assert.equal((await execute({ timezone: "Asia/Kathmandu" })).body.errors[0].code, "timezone_confirmation_required");
  assert.equal(rule.schedule_revision, 3);
  const confirmed = await execute({ timezone: "Asia/Kathmandu", expectedTimezone: "UTC", confirmTimezoneChange: true });
  assert.equal(confirmed.body.data.timezone, "Asia/Kathmandu");
  assert.equal(rule.schedule_revision, 4);
  assert.equal(rule.next_slot_at.toISOString(), "2026-12-04T12:15:00.000Z");
  assert.equal(posts[1].status, "draft");
  assert.deepEqual([posts[0], posts[2], posts[3]], preserved);
  assert.equal((await execute({ timezone: "Asia/Dubai", expectedTimezone: "UTC", confirmTimezoneChange: true })).body.errors[0].code, "location_timezone_changed");
});
