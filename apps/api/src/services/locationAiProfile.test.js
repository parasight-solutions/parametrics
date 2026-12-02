import test from "node:test";
import assert from "node:assert/strict";

import {
  buildLocationAiProfileFromOrganization,
  locationFirstAiRecurrenceEnabled,
  requireLocationAiProfile,
  requireAiRecurrenceLocationAccess,
  buildAiRecurrenceScope,
} from "./locationAiProfile.js";

test("Phase 4 remains disabled unless explicitly enabled", () => {
  assert.equal(locationFirstAiRecurrenceEnabled({}), false);
  assert.equal(locationFirstAiRecurrenceEnabled({ LOCATION_FIRST_AI_RECURRENCE_ENABLED: "true" }), true);
});

test("profile snapshot contains only configuration consumed by AI generation", () => {
  const migratedAt = new Date("2026-12-02T10:00:00.000Z");
  const profile = buildLocationAiProfileFromOrganization({
    userId: "user-1",
    locationId: "location-1",
    organization: {
      id: "org-1",
      name: "Example Café",
      website: "https://example.test",
      industry: "Hospitality",
      description: "Neighborhood café",
      timezone: "Asia/Kolkata",
      language_code: "en-IN",
      brand: { colors: ["green"] },
      brand_voice: { tone: "warm" },
      keywords: ["coffee"],
      onboarding: { tone: "friendly", language: "en", services: ["Breakfast"] },
      ignored_secret: "do-not-copy",
    },
    now: migratedAt,
  });

  assert.deepEqual(profile, {
    user_id: "user-1",
    location_id: "location-1",
    schema_version: 1,
    name: "Example Café",
    website: "https://example.test",
    industry: "Hospitality",
    description: "Neighborhood café",
    timezone: "Asia/Kolkata",
    language_code: "en-IN",
    brand: { colors: ["green"] },
    brand_voice: { tone: "warm" },
    keywords: ["coffee"],
    onboarding: { tone: "friendly", language: "en", services: ["Breakfast"] },
    migration_provenance: {
      source: "organization",
      source_organization_id: "org-1",
      migrated_at: migratedAt,
    },
    created_at: migratedAt,
    updated_at: migratedAt,
  });
  assert.equal(Object.hasOwn(profile, "ignored_secret"), false);
});

test("enabled profile resolution requires exactly one user/location profile", async () => {
  const collection = {
    find: () => ({ limit: () => ({ toArray: async () => [
      { user_id: "user-1", location_id: "location-1" },
      { user_id: "user-1", location_id: "location-1" },
    ] }) }),
  };
  await assert.rejects(
    requireLocationAiProfile("user-1", "location-1", { profilesCollection: collection }),
    (error) => error.code === "location_ai_profile_ambiguous" && error.status === 409,
  );
});

test("enabled profile resolution rejects a missing profile without fallback", async () => {
  const collection = {
    find: () => ({ limit: () => ({ toArray: async () => [] }) }),
  };
  await assert.rejects(
    requireLocationAiProfile("user-1", "location-1", { profilesCollection: collection }),
    (error) => error.code === "location_ai_profile_missing" && error.status === 409,
  );
});

test("enabled recurrence access uses exact user/location ownership and no membership fallback", async () => {
  let legacyCalls = 0;
  const location = { id: "location-1", user_id: "user-1", organization_id: "org-1", client_id: "client-1" };
  const access = await requireAiRecurrenceLocationAccess({
    userId: "user-1", locationId: "location-1", allowedRoles: ["owner"],
    env: { LOCATION_FIRST_AI_RECURRENCE_ENABLED: "true" },
  }, {
    requireLegacyAccess: async () => { legacyCalls += 1; },
    requireUserAccess: async (userId, locationId, options) => {
      assert.equal(userId, "user-1");
      assert.equal(locationId, "location-1");
      assert.equal(options.requireCanonicalSelection, true);
      return location;
    },
  });
  assert.equal(legacyCalls, 0);
  assert.equal(access.authorizationMode, "user_location");
  assert.deepEqual(buildAiRecurrenceScope(location, {}, { LOCATION_FIRST_AI_RECURRENCE_ENABLED: "true" }), {
    user_id: "user-1", location_id: "location-1",
  });
});
