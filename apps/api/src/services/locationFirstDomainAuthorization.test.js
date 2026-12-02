import assert from "node:assert/strict";
import test from "node:test";

import {
  assertDomainResourceScope,
  buildDomainLocationScope,
  domainAuthorizationAuditMetadata,
  locationFirstDomainAuthorizationEnabled,
  requireDomainLocationAccess,
} from "./locationFirstDomainAuthorization.js";

const location = {
  id: "location-1",
  user_id: "user-1",
  organization_id: "org-1",
  client_id: "client-1",
};

test("location-first domain flags default false and remain independent", () => {
  assert.equal(locationFirstDomainAuthorizationEnabled("posts", {}), false);
  assert.equal(locationFirstDomainAuthorizationEnabled("reviews", {}), false);
  const postsOnly = { LOCATION_FIRST_POSTS_AUTH_ENABLED: "true", LOCATION_FIRST_REVIEWS_AUTH_ENABLED: "false" };
  assert.equal(locationFirstDomainAuthorizationEnabled("posts", postsOnly), true);
  assert.equal(locationFirstDomainAuthorizationEnabled("reviews", postsOnly), false);
  const reviewsOnly = { LOCATION_FIRST_POSTS_AUTH_ENABLED: "false", LOCATION_FIRST_REVIEWS_AUTH_ENABLED: "true" };
  assert.equal(locationFirstDomainAuthorizationEnabled("posts", reviewsOnly), false);
  assert.equal(locationFirstDomainAuthorizationEnabled("reviews", reviewsOnly), true);
});

test("legacy mode delegates without changing organization authorization", async () => {
  let legacyCalls = 0;
  const result = await requireDomainLocationAccess({
    domain: "posts", userId: "user-1", locationId: "location-1", allowedRoles: ["owner"], env: {},
  }, {
    requireLegacyAccess: async (params) => {
      legacyCalls += 1;
      assert.deepEqual(params.allowedRoles, ["owner"]);
      return { location, membership: { role: "owner" } };
    },
    requireUserAccess: async () => { throw new Error("must not run"); },
  });
  assert.equal(legacyCalls, 1);
  assert.equal(result.authorizationMode, "organization");
  assert.equal(result.membership.role, "owner");
});

test("enabled mode uses exact user/location access with provider and canonical selection validation", async () => {
  let observed;
  const result = await requireDomainLocationAccess({
    domain: "reviews", userId: "user-1", locationId: "location-1", provider: "google",
    allowedRoles: ["owner"], env: { LOCATION_FIRST_REVIEWS_AUTH_ENABLED: "true" },
  }, {
    requireLegacyAccess: async () => { throw new Error("must not run"); },
    requireUserAccess: async (...args) => { observed = args; return location; },
  });
  assert.deepEqual(observed[0], "user-1");
  assert.deepEqual(observed[1], "location-1");
  assert.equal(observed[2].provider, "google");
  assert.equal(observed[2].requireProviderBinding, true);
  assert.equal(observed[2].requireCanonicalSelection, true);
  assert.equal(result.authorizationMode, "user_location");
  assert.equal(result.membership, null);
});

test("enabled mode cannot disable mandatory provider and canonical-selection checks", async () => {
  let options;
  await requireDomainLocationAccess({
    domain: "posts", userId: "user-1", locationId: "location-1",
    env: { LOCATION_FIRST_POSTS_AUTH_ENABLED: "true" },
  }, {
    userAccessOptions: { requireProviderBinding: false, requireCanonicalSelection: false },
    requireUserAccess: async (_userId, _locationId, observed) => { options = observed; return location; },
  });
  assert.equal(options.requireProviderBinding, true);
  assert.equal(options.requireCanonicalSelection, true);
});

test("legacy audit metadata preserves the existing membership-role shape", () => {
  assert.deepEqual(domainAuthorizationAuditMetadata({
    authorizationMode: "organization", membership: { role: "manager" },
  }), { membership_role: "manager" });
  assert.deepEqual(domainAuthorizationAuditMetadata({ authorizationMode: "user_location" }), {
    authorization_mode: "user_location",
  });
});

test("enabled mode never falls back after user/location denial", async () => {
  let legacyCalls = 0;
  await assert.rejects(requireDomainLocationAccess({
    domain: "posts", userId: "user-2", locationId: "location-1",
    env: { LOCATION_FIRST_POSTS_AUTH_ENABLED: "true" },
  }, {
    requireLegacyAccess: async () => { legacyCalls += 1; return { location }; },
    requireUserAccess: async () => { throw Object.assign(new Error("not found"), { status: 404 }); },
  }), (error) => error.status === 404);
  assert.equal(legacyCalls, 0);
});

test("domain scope and assertions switch only when the matching flag is enabled", () => {
  const legacyPost = { ...location, user_id: "user-1", location_id: "location-1" };
  const env = { LOCATION_FIRST_POSTS_AUTH_ENABLED: "true", LOCATION_FIRST_REVIEWS_AUTH_ENABLED: "false" };
  assert.deepEqual(buildDomainLocationScope("posts", location, { status: "published" }, env), {
    user_id: "user-1", location_id: "location-1", status: "published",
  });
  assert.deepEqual(buildDomainLocationScope("reviews", location, { provider: "google" }, env), {
    user_id: "user-1", organization_id: "org-1", client_id: "client-1", location_id: "location-1", provider: "google",
  });
  assert.equal(assertDomainResourceScope("posts", legacyPost, location, "post", env), legacyPost);
  assert.throws(() => assertDomainResourceScope("posts", { ...legacyPost, user_id: "user-2" }, location, "post", env), (error) => error.code === "scope_mismatch");
});
