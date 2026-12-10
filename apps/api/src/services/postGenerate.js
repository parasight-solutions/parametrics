import crypto from "node:crypto";
import { DateTime } from "luxon";

import { col } from "../lib/mongo.js";
import { generateGbpPost } from "./postAi.js";
import { requireLocationAiProfile } from "./locationAiProfile.js";
import { requireUserLocationAccess } from "./ownership.js";
import { recurrenceWorkIsCurrent, supersededRecurrencePatch } from "./scheduledRecurrence.js";
import { assertJobEpoch, fenceGoogleWrites, GOOGLE_DISCONNECTED, backgroundGoogleWorkFence } from "./googleConnection.js";

function isQuotaError(message) {
  return message.includes("You exceeded your current quota")
    || message.includes("insufficient_quota")
    || message.includes("check your plan and billing details");
}

export async function processPostGenerationJob(data = {}, dependencies = {}) {
  const postId = String(data.postId || "").trim();
  if (!postId) return { status: "invalid" };
  let posts = dependencies.posts || await col("posts");
  const generate = dependencies.generate || generateGbpPost;
  const attemptId = (dependencies.randomId || crypto.randomUUID)();
  const claimedAt = dependencies.now ? dependencies.now() : new Date();
  const requireLocation = dependencies.requireLocation || requireUserLocationAccess;
  const locationAccess = { provider: "google", requireProviderBinding: true, requireCanonicalSelection: true, backgroundGoogleWork: true };
  const candidate = await posts.findOne({ id: postId });
  if (candidate?.status !== "draft" || candidate.ai_status !== "pending" || candidate.paused_reason) return { status: "not_claimed" };
  let fence;
  try {
    const location = await requireLocation(candidate.user_id, candidate.location_id, locationAccess);
    assertJobEpoch(location, data.connectionEpoch);
    const createFence = dependencies.createFence ?? (dependencies.posts ? null : backgroundGoogleWorkFence);
    fence = createFence?.(location);
    posts = fenceGoogleWrites(posts, fence);
  } catch (error) {
    if (error.code === GOOGLE_DISCONNECTED) return { status: "paused" };
    throw error;
  }
  try {
    const claim = await posts.updateOne(
      { id: postId, user_id: candidate.user_id, location_id: candidate.location_id, status: "draft", ai_status: "pending",
        ...(fence && { paused_reason: null }) },
      { $set: { ai_status: "working", ai_error: null, ai_generation_attempt_id: attemptId, updated_at: claimedAt } },
    );
    if (claim.modifiedCount !== 1) return { status: "not_claimed" };

    const post = await posts.findOne({ id: postId, ai_generation_attempt_id: attemptId }, { projection: { _id: 0 } });
    if (!post) return { status: "missing" };
    const attemptFilter = { id: postId, user_id: post.user_id, location_id: post.location_id,
      status: post.status, ai_status: "working", ai_generation_attempt_id: attemptId };
    const now = () => dependencies.now ? dependencies.now() : new Date();
    const checkRevision = async () => {
      if (await recurrenceWorkIsCurrent(post, now(), dependencies.rules)) return true;
      await posts.updateOne(attemptFilter, { $set: {
        ...supersededRecurrencePatch(now()), ai_status: "error", ai_error: "recurrence_slot_inactive",
      } });
      return false;
    };
    let businessContext;
    const profiles = dependencies.profiles || await col("location_ai_profiles");
    try {
      if (!await checkRevision()) return { status: "stale" };
      businessContext = await requireLocationAiProfile(post.user_id, post.location_id, { profilesCollection: profiles });
    } catch (error) {
      if (error.code === GOOGLE_DISCONNECTED) throw error;
      const update = await posts.updateOne(attemptFilter, {
        $set: { ai_status: "error", ai_error: error?.code || "location_ai_profile_missing", updated_at: now() },
      });
      return { status: update.modifiedCount === 1 ? "blocked" : "stale" };
    }

    const locationTitle = post.provider_location_name || post.location_id;
    const timezone = businessContext.timezone;
    const whenLocal = post.planned_for
      ? DateTime.fromJSDate(new Date(post.planned_for)).setZone(timezone).toFormat("dd LLL yyyy, HH:mm")
      : DateTime.now().setZone(timezone).toFormat("dd LLL yyyy, HH:mm");
    const seedPrompt = post.recurrence_instructions ||
      (String(post.summary || "").includes("Generating content") ? "" : String(post.summary || ""));

    try {
      if (!await checkRevision()) return { status: "stale" };
      await fence?.check();
      const out = await generate({ org: businessContext, locationTitle, whenLocalStr: whenLocal, seedPrompt });
      if (typeof out?.summary !== "string" || !out.summary.trim() || out.summary.trim() === "(Generating content...)") {
        throw new Error("Invalid generated post content");
      }
      if (!await checkRevision()) return { status: "stale" };
      const finishedAt = now();
      const patch = {
        summary: out.summary,
        ai_status: "done",
        ai_error: null,
        ai_model: out.modelUsed,
        ai_generated_at: finishedAt,
        updated_at: finishedAt,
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
      if (error.code === GOOGLE_DISCONNECTED) throw error;
      const message = String(error?.message || error || "").trim();
      const quota = isQuotaError(message);
      const update = await posts.updateOne(attemptFilter, {
        $set: {
          ai_status: quota || dependencies.finalAttempt ? "error" : "pending",
          ai_error: quota ? "openai_quota_exceeded (add credits / increase limits)" : (message || "ai_failed"),
          updated_at: now(),
        },
      });
      if (update.modifiedCount !== 1) return { status: "stale" };
      if (quota) return { status: "blocked" };
      throw error;
    }
  } catch (error) {
    if (error.code === GOOGLE_DISCONNECTED) return { status: "paused" };
    throw error;
  }
}
