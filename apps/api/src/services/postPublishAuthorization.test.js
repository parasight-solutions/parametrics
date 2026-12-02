import assert from "node:assert/strict";
import test from "node:test";

import { authorizePostForPublishing } from "./postPublishAuthorization.js";

const post = {
  id: "post-1",
  user_id: "user-1",
  location_id: "location-1",
  organization_id: "org-1",
  client_id: "client-1",
};

const location = {
  id: "location-1",
  user_id: "user-1",
  organization_id: "org-1",
  client_id: "client-1",
  provider: "google",
};

test("publishing rejects a missing queue user before reading a post", async () => {
  let reads = 0;
  await assert.rejects(authorizePostForPublishing({ postId: "post-1", userId: "" }, {
    posts: { findOne: async () => { reads += 1; return post; } },
  }), (error) => error.code === "missing_userId");
  assert.equal(reads, 0);
});

test("publishing loads the post through the exact queued user and rejects forged users", async () => {
  const filters = [];
  await assert.rejects(authorizePostForPublishing({ postId: "post-1", userId: "attacker" }, {
    posts: {
      findOne: async (filter) => {
        filters.push(filter);
        return filter.user_id === post.user_id ? post : null;
      },
    },
  }), (error) => error.code === "post_not_found");
  assert.deepEqual(filters, [{ id: "post-1", user_id: "attacker" }]);
});

test("disabled Posts authorization preserves the historical owned-location worker policy", async () => {
  let organizationAccessCalls = 0;
  let ownedLocationCalls = 0;
  const result = await authorizePostForPublishing({
    postId: "post-1", userId: "user-1", env: {
      LOCATION_FIRST_POSTS_AUTH_ENABLED: "false",
      LOCATION_FIRST_REVIEWS_AUTH_ENABLED: "true",
    },
  }, {
    posts: { findOne: async () => post },
    requireLegacyOwnedLocation: async (userId, locationId, options) => {
      ownedLocationCalls += 1;
      assert.equal(userId, "user-1");
      assert.equal(locationId, "location-1");
      assert.equal(options.provider, "google");
      return location;
    },
    requireOrganizationAccess: async () => {
      organizationAccessCalls += 1;
      throw new Error("worker must not require organization membership");
    },
  });
  assert.equal(result.post, post);
  assert.equal(result.location, location);
  assert.equal(ownedLocationCalls, 1);
  assert.equal(organizationAccessCalls, 0);
});

test("enabled Posts authorization never falls back to the legacy worker policy", async () => {
  let legacyCalls = 0;
  await assert.rejects(authorizePostForPublishing({
    postId: "post-1", userId: "user-1",
    env: { LOCATION_FIRST_POSTS_AUTH_ENABLED: "true" },
  }, {
    posts: { findOne: async () => post },
    requireLegacyOwnedLocation: async () => { legacyCalls += 1; return location; },
    requireUserAccess: async () => {
      throw Object.assign(new Error("canonical binding rejected"), {
        status: 409, code: "canonical_google_selection_mismatch",
      });
    },
  }), (error) => error.code === "canonical_google_selection_mismatch");
  assert.equal(legacyCalls, 0);
});
