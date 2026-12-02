import crypto from "node:crypto";
import { DateTime } from "luxon";

import { col } from "../lib/mongo.js";
import { generateGbpPost } from "./postAi.js";
import { locationFirstAiRecurrenceEnabled, requireLocationAiProfile } from "./locationAiProfile.js";
import { requireUserLocationAccess } from "./ownership.js";

function isQuotaError(message) {
  return message.includes("You exceeded your current quota")
    || message.includes("insufficient_quota")
    || message.includes("check your plan and billing details");
}

export async function processPostGenerationJob(data = {}, dependencies = {}) {
  const postId = String(data.postId || "").trim();
  if (!postId) return { status: "invalid" };
  const posts = dependencies.posts || await col("posts");
  const env = dependencies.env || process.env;
  const generate = dependencies.generate || generateGbpPost;
  const attemptId = (dependencies.randomId || crypto.randomUUID)();
  const claimedAt = dependencies.now ? dependencies.now() : new Date();
  const claim = await posts.updateOne(
    { id: postId, status: "draft", ai_status: "pending" },
    { $set: { ai_status: "working", ai_error: null, ai_generation_attempt_id: attemptId, updated_at: claimedAt } },
  );
  if (claim.modifiedCount !== 1) return { status: "not_claimed" };

  const post = await posts.findOne({ id: postId, ai_generation_attempt_id: attemptId }, { projection: { _id: 0 } });
  if (!post) return { status: "missing" };
  const attemptFilter = { id: postId, user_id: post.user_id, location_id: post.location_id,
    status: post.status, ai_status: "working", ai_generation_attempt_id: attemptId };
  let businessContext;
  if (locationFirstAiRecurrenceEnabled(env)) {
    const profiles = dependencies.profiles || await col("location_ai_profiles");
    try {
      await (dependencies.requireLocation || requireUserLocationAccess)(post.user_id, post.location_id, { provider: "google" });
      businessContext = await requireLocationAiProfile(post.user_id, post.location_id, { profilesCollection: profiles });
    } catch (error) {
      const update = await posts.updateOne(attemptFilter, {
        $set: { ai_status: "error", ai_error: error?.code || "location_ai_profile_missing", updated_at: new Date() },
      });
      return { status: update.modifiedCount === 1 ? "blocked" : "stale" };
    }
  } else {
    const organizations = dependencies.organizations || await col("orgs");
    businessContext = await organizations.findOne(
      { user_id: post.user_id, id: post.ai_org_id },
      { projection: { _id: 0 } },
    );
    if (!businessContext) {
      const update = await posts.updateOne(attemptFilter, {
        $set: { ai_status: "error", ai_error: "org_not_found", updated_at: new Date() },
      });
      return { status: update.modifiedCount === 1 ? "blocked" : "stale" };
    }
  }

  const locationTitle = post.provider_location_name || post.location_id;
  const timezone = businessContext.timezone || "Asia/Kolkata";
  const whenLocal = post.planned_for
    ? DateTime.fromJSDate(new Date(post.planned_for)).setZone(timezone).toFormat("dd LLL yyyy, HH:mm")
    : DateTime.now().setZone(timezone).toFormat("dd LLL yyyy, HH:mm");
  const seedPrompt = String(post.summary || "").includes("Generating content") ? "" : String(post.summary || "");

  try {
    const out = await generate({ org: businessContext, locationTitle, whenLocalStr: whenLocal, seedPrompt });
    const now = new Date();
    const patch = {
      summary: out.summary,
      ai_status: "done",
      ai_error: null,
      ai_model: out.modelUsed,
      ai_generated_at: now,
      updated_at: now,
    };
    if (post.recurrence_mode === "auto" && post.auto_publish_at) {
      patch.status = "scheduled";
      patch.scheduled_at = new Date(post.auto_publish_at);
    } else {
      patch.status = "draft";
      patch.scheduled_at = null;
    }
    const update = await posts.updateOne(attemptFilter, { $set: patch });
    return { status: update.modifiedCount === 1 ? "generated" : "stale" };
  } catch (error) {
    const message = String(error?.message || error || "").trim();
    const quota = isQuotaError(message);
    const update = await posts.updateOne(attemptFilter, {
      $set: {
        ai_status: quota || dependencies.finalAttempt ? "error" : "pending",
        ai_error: quota ? "openai_quota_exceeded (add credits / increase limits)" : (message || "ai_failed"),
        updated_at: new Date(),
      },
    });
    if (update.modifiedCount !== 1) return { status: "stale" };
    if (quota) return { status: "blocked" };
    throw error;
  }
}
