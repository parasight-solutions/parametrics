import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDomainLocationScope,
  requireDomainLocationAccess,
} from "./locationFirstDomainAuthorization.js";

const location = {
  id: "location-1",
  user_id: "user-1",
  organization_id: "org-1",
  client_id: "client-1",
  provider: "google",
};

const configurations = [
  { name: "both disabled", posts: false, reviews: false },
  { name: "Posts enabled only", posts: true, reviews: false },
  { name: "Reviews enabled only", posts: false, reviews: true },
  { name: "both enabled", posts: true, reviews: true },
];

for (const configuration of configurations) {
  test(`authorization configuration matrix: ${configuration.name}`, async () => {
    const env = {
      LOCATION_FIRST_POSTS_AUTH_ENABLED: String(configuration.posts),
      LOCATION_FIRST_REVIEWS_AUTH_ENABLED: String(configuration.reviews),
    };
    const calls = { posts: { legacy: 0, user: 0 }, reviews: { legacy: 0, user: 0 } };

    for (const domain of ["posts", "reviews"]) {
      const result = await requireDomainLocationAccess({
        domain, userId: "user-1", locationId: "location-1", provider: "google",
      }, {
        env,
        requireLegacyAccess: async () => {
          calls[domain].legacy += 1;
          return { location, membership: { role: "owner" } };
        },
        requireUserAccess: async (userId, locationId, options) => {
          calls[domain].user += 1;
          assert.equal(userId, "user-1");
          assert.equal(locationId, "location-1");
          assert.equal(options.requireProviderBinding, true);
          assert.equal(options.requireCanonicalSelection, true);
          return location;
        },
      });
      const enabled = configuration[domain];
      assert.equal(result.authorizationMode, enabled ? "user_location" : "organization");
      assert.deepEqual(buildDomainLocationScope(domain, location, {}, env), enabled
        ? { user_id: "user-1", location_id: "location-1" }
        : {
            user_id: "user-1", organization_id: "org-1",
            client_id: "client-1", location_id: "location-1",
          });
    }

    assert.deepEqual(calls.posts, configuration.posts
      ? { legacy: 0, user: 1 }
      : { legacy: 1, user: 0 });
    assert.deepEqual(calls.reviews, configuration.reviews
      ? { legacy: 0, user: 1 }
      : { legacy: 1, user: 0 });
  });
}
