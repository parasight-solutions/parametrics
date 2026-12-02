import assert from "node:assert/strict";
import test from "node:test";
import { locationAiProfileHandler, parseLocationAiProfilePatch } from "./recurrence.js";

test("profile edits accept business fields and reject invalid schedule timezone", () => {
  assert.deepEqual(parseLocationAiProfilePatch({ user_id: "foreign", location_id: "foreign", tone: " warm ", keywords: [" coffee "] }),
    { "onboarding.tone": "warm", keywords: ["coffee"] });
  assert.throws(() => parseLocationAiProfilePatch({ timezone: "invalid" }), { status: 400 });
});

test("disabled profile requests do not read ownership or profiles", async () => {
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  await locationAiProfileHandler({}, res, { env: {}, getCollection: () => assert.fail("unexpected collection") });
  assert.equal(res.code, 409);
  assert.equal(res.body.errors[0].code, "location_ai_profiles_disabled");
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
