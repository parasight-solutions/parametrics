import assert from "node:assert/strict";
import test from "node:test";
import { locationAiProfileHandler, parseLocationAiProfilePatch, planNowHandler, recurringPostsHandler, saveRecurrenceRule, scheduleAction } from "./recurrence.js";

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
    updateOne: async (scope, { $set }) => {
      assert.deepEqual(scope, { user_id: "owner", location_id: "loc", id: { $exists: false } });
      rule = $set;
      return { upsertedCount: 1 };
    },
  };
  const deps = { now, requireAccess: async () => ({ location }),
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
  assert.deepEqual(res.body.data, { profile });
});
