import test from "node:test";
import assert from "node:assert/strict";

import { processPostGenerationJob } from "./postGenerate.js";

function postsCollection(post) {
  return {
    post: { status: "draft", ...post },
    async findOne(query) {
      return this.post && this.post.id === query.id ? { ...this.post } : null;
    },
    async updateOne(filter, update) {
      if (!this.post || this.post.id !== filter.id) return { modifiedCount: 0 };
      for (const [key, expected] of Object.entries(filter)) {
        if (key === "id") continue;
        if (this.post[key] instanceof Date && expected instanceof Date) {
          if (this.post[key].getTime() !== expected.getTime()) return { modifiedCount: 0 };
        } else if (this.post[key] !== expected) return { modifiedCount: 0 };
      }
      Object.assign(this.post, update.$set || {});
      return { modifiedCount: 1 };
    },
  };
}

test("enabled generation uses the exact location profile and does not load Organization context", async () => {
  const posts = postsCollection({
    id: "post-1", user_id: "user-1", location_id: "loc-1", ai_status: "pending",
    planned_for: new Date("2026-12-03T10:00:00Z"), recurrence_mode: "manual",
  });
  let orgReads = 0;
  let generatedWith;
  const result = await processPostGenerationJob({ postId: "post-1" }, {
    posts,
    organizations: { findOne: async () => { orgReads += 1; return null; } },
    profiles: { find: () => ({ limit: () => ({ toArray: async () => [{
      user_id: "user-1", location_id: "loc-1", schema_version: 1,
      name: "Location profile", timezone: "Asia/Kolkata",
    }] }) }) },
    env: { LOCATION_FIRST_AI_RECURRENCE_ENABLED: "true" },
    requireLocation: async () => ({}),
    generate: async (input) => { generatedWith = input; return { summary: "Generated", modelUsed: "test" }; },
    randomId: () => "attempt-1",
  });
  assert.equal(result.status, "generated");
  assert.equal(orgReads, 0);
  assert.equal(generatedWith.org.name, "Location profile");
  assert.equal(posts.post.summary, "Generated");
  assert.equal(posts.post.ai_status, "done");
});

test("missing enabled profile blocks generation without Organization fallback", async () => {
  const posts = postsCollection({ id: "post-1", user_id: "user-1", location_id: "loc-1", ai_status: "pending" });
  let generated = false;
  const result = await processPostGenerationJob({ postId: "post-1" }, {
    posts,
    organizations: { findOne: async () => ({ id: "org-1" }) },
    profiles: { find: () => ({ limit: () => ({ toArray: async () => [] }) }) },
    env: { LOCATION_FIRST_AI_RECURRENCE_ENABLED: "true" },
    requireLocation: async () => ({}),
    generate: async () => { generated = true; },
    randomId: () => "attempt-1",
  });
  assert.equal(result.status, "blocked");
  assert.equal(posts.post.ai_error, "location_ai_profile_missing");
  assert.equal(generated, false);
});

test("transient generation failure returns the post to pending for BullMQ retry", async () => {
  const posts = postsCollection({
    id: "post-1", user_id: "user-1", location_id: "loc-1", ai_org_id: "org-1", ai_status: "pending",
  });
  await assert.rejects(processPostGenerationJob({ postId: "post-1" }, {
    posts,
    requireLocation: async () => ({}),
    profiles: { findOne: async () => ({ schema_version: 1, timezone: "UTC" }) },
    env: {},
    generate: async () => { throw new Error("temporary outage"); },
    randomId: () => "attempt-1",
  }), /temporary outage/);
  assert.equal(posts.post.ai_status, "pending");
  assert.equal(posts.post.ai_error, "temporary outage");
});

test("stale generation attempt cannot overwrite a newer claim", async () => {
  const posts = postsCollection({
    id: "post-1", user_id: "user-1", location_id: "loc-1", ai_org_id: "org-1", ai_status: "pending",
  });
  const result = await processPostGenerationJob({ postId: "post-1" }, {
    posts,
    requireLocation: async () => ({}),
    profiles: { findOne: async () => ({ schema_version: 1, timezone: "UTC" }) },
    env: {},
    generate: async () => {
      posts.post.ai_generation_attempt_id = "newer-attempt";
      return { summary: "Stale", modelUsed: "test" };
    },
    randomId: () => "attempt-1",
  });
  assert.equal(result.status, "stale");
  assert.notEqual(posts.post.summary, "Stale");
});

test("an existing scheduled post is never claimed for generation", async () => {
  const scheduledAt = new Date("2026-12-03T10:00:00Z");
  const posts = postsCollection({ id: "post-1", status: "scheduled", ai_status: "pending", scheduled_at: scheduledAt });
  const result = await processPostGenerationJob({ postId: "post-1" }, { posts, env: {} });
  assert.equal(result.status, "not_claimed");
  assert.equal(posts.post.scheduled_at, scheduledAt);
});
