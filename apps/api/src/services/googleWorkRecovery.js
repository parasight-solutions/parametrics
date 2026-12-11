import { col } from "../lib/mongo.js";
import { GOOGLE_DISCONNECTED, backgroundGoogleWorkFence } from "./googleConnection.js";
import { requireUserLocationAccess } from "./ownership.js";
import { publishedPostUpdate } from "./postPublishLifecycle.js";

export function resumePostUpdate(post, now) {
  const generating = post.status === "draft" && post.ai_status === "pending" && post.recurrence_rule_id && !post.recurrence_user_edited_at;
  const future = (generating ? post.planned_for : post.scheduled_at) > now;
  if (future) return {
    $set: { status: generating ? "draft" : "scheduled", updated_at: now },
    $unset: { paused_reason: "", google_paused_epoch: "" },
  };
  return { $set: { status: "draft", paused_reason: "google_schedule_missed", updated_at: now } };
}

export async function recoverGoogleWork({ now = new Date(), collection = col, createFence = backgroundGoogleWorkFence,
  requireLocation = requireUserLocationAccess } = {}) {
  const locations = await collection("locations");
  const posts = await collection("posts");
  const restored = await locations.find({ google_resume: { $type: "object" }, google_suspension: null })
    .sort({ "google_resume.checked_at": 1, "google_resume.verified_at": 1 }).limit(20).toArray();
  for (const location of restored) {
    try {
      await createFence(location).commit(async (session) => {
        const scope = { user_id: location.user_id, location_id: location.id,
          paused_reason: GOOGLE_DISCONNECTED, google_paused_epoch: location.google_resume.epoch };
        const pending = await posts.find(scope, { session }).limit(50).toArray();
        let resumed = 0;
        let missed = 0;
        for (const post of pending) {
          const update = resumePostUpdate(post, now);
          const result = await posts.updateOne({ _id: post._id, ...scope }, update, { session });
          if (update.$unset) resumed += result.modifiedCount;
          else missed += result.modifiedCount;
        }
        await locations.updateOne({
          _id: location._id, google_resume: location.google_resume,
        }, {
          $inc: { "google_recovery.resumed": resumed, "google_recovery.missed": missed },
          ...(pending.length < 50 && { $unset: { google_resume: "" }, $set: { "google_recovery.pending": false } }),
        }, { session });
      });
    } catch (error) {
      if (error.code !== GOOGLE_DISCONNECTED) throw error;
      await locations.updateOne({ _id: location._id, google_resume: location.google_resume }, {
        $set: { "google_resume.checked_at": now },
      });
    }
  }

  // A worker can crash after reserving a provider call. Never re-dispatch that reservation.
  const abandoned = await posts.find({
    status: "publishing", "publish_dispatch.at": { $lte: new Date(now.getTime() - 15 * 60_000) },
  }).limit(50).toArray();
  for (const post of abandoned) {
    await posts.updateOne({ _id: post._id, status: "publishing", "publish_dispatch.attempt_id": post.publish_dispatch.attempt_id }, {
      $set: { status: "draft", paused_reason: "google_publish_uncertain" }, $unset: { publish_attempt_id: "" },
    });
  }

  const acknowledged = await posts.find({
    paused_reason: "google_publish_uncertain", "publish_dispatch.acknowledged.provider_post_name": { $type: "string" },
  }).sort({ "publish_dispatch.reconciliation_checked_at": 1 }).limit(50).toArray();
  for (const post of acknowledged) {
    const scope = { _id: post._id, user_id: post.user_id, location_id: post.location_id,
      paused_reason: "google_publish_uncertain", "publish_dispatch.attempt_id": post.publish_dispatch.attempt_id };
    try {
      const location = await requireLocation(post.user_id, post.location_id, {
        provider: "google", requireProviderBinding: true, requireCanonicalSelection: true, backgroundGoogleWork: true,
      });
      const fields = post.publish_dispatch.acknowledged;
      if (!fields.provider_post_name.startsWith(`${location.provider_account_name}/${location.provider_location_name}/localPosts/`)) continue;
      const acknowledgement = post.publish_dispatch.acknowledged_at;
      const acknowledgedAt = acknowledgement instanceof Date && Number.isFinite(acknowledgement.getTime())
        ? acknowledgement : null;
      await createFence(location).commit((session) => posts.updateOne(scope,
        publishedPostUpdate({ providerFields: fields, now, acknowledgedAt, clear: ["google_paused_epoch"] }),
        { session }));
    } catch (error) {
      if (![GOOGLE_DISCONNECTED, "canonical_google_selection_mismatch", "invalid_provider_binding", "not_found", "location_disabled"].includes(error.code)) throw error;
    } finally {
      await posts.updateOne(scope, { $set: { "publish_dispatch.reconciliation_checked_at": now } });
    }
  }
}
