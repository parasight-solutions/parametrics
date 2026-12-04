import assert from "node:assert/strict";
import test from "node:test";
import { locationAiProfileHandler, parseLocationAiProfilePatch, planNowHandler } from "./recurrence.js";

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
