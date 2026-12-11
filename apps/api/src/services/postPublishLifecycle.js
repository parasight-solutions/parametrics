function unwrapFindOneAndUpdate(result) {
  if (!result) return null;
  return Object.prototype.hasOwnProperty.call(result, "value")
    ? result.value
    : result;
}

function matched(result) {
  return Number(result?.matchedCount || 0) === 1;
}

export async function claimPostForPublishing(
  posts,
  { postId, userId, attemptId, now = new Date(), session },
) {
  const result = await posts.findOneAndUpdate(
    {
      id: postId,
      user_id: userId,
      status: { $in: ["queued", "retrying"] },
      paused_reason: null,
      publish_dispatch: null,
    },
    {
      $set: {
        status: "publishing",
        publish_attempt_id: attemptId,
        last_attempt_at: now,
        updated_at: now,
      },
      $unset: {
        provider_error: "",
        provider_error_detail: "",
      },
    },
    { returnDocument: "after", ...(session && { session }) },
  );

  return unwrapFindOneAndUpdate(result);
}

export async function markPostPublished(
  posts,
  { scope, attemptId, providerFields, now = new Date(), session },
) {
  const result = await posts.updateOne(
    { ...scope, status: "publishing", publish_attempt_id: attemptId },
    publishedPostUpdate({ providerFields, now, acknowledgedAt: now }),
    { session },
  );
  return matched(result);
}

export function publishedPostUpdate({ providerFields, now, acknowledgedAt, clear = [] }) {
  return [
    { $set: {
      ...Object.fromEntries(Object.entries(providerFields).map(([key, value]) => [key, { $literal: value }])),
      status: "published",
      provider_error: null,
      updated_at: now,
      ...(acknowledgedAt && { published_at: { $ifNull: ["$published_at", acknowledgedAt] } }),
    } },
    { $unset: ["provider_error_detail", "publish_attempt_id", "publish_dispatch", "paused_reason", ...clear] },
  ];
}

export async function markPostPublishFailure(
  posts,
  {
    scope,
    attemptId,
    status,
    providerError,
    detail = null,
    metadata = {},
    now = new Date(),
  },
) {
  if (!["failed", "retrying"].includes(status)) {
    throw new Error("invalid_publish_failure_status");
  }

  const result = await posts.updateOne(
    { ...scope, status: "publishing", publish_attempt_id: attemptId, publish_dispatch: null },
    {
      $set: {
        status,
        provider_error: providerError || "publish_failed",
        provider_error_detail: detail,
        last_attempt_at: now,
        last_job_id: metadata.jobId || null,
        attempts_made: metadata.attempt || null,
        updated_at: now,
      },
      $unset: { publish_attempt_id: "" },
    },
  );
  return matched(result);
}
