import "../startup/env.js";

import { Worker } from "bullmq";
import { col } from "../lib/mongo.js";
import { makeQueue } from "../lib/queues.js";
import { processPostGenerationJob } from "../services/postGenerate.js";
import { backgroundGoogleWorkFence, locationEpoch, scopedJobId } from "../services/googleConnection.js";
import { requireUserLocationAccess } from "../services/ownership.js";

const q = makeQueue("post-generate");

console.log("post-generate worker booted");
console.log("[post-generate] OPENAI_API_KEY set =", !!process.env.OPENAI_API_KEY, "cwd =", process.cwd());

const concurrency = Number(process.env.POST_GEN_CONCURRENCY || 2);
const attempts = Number(process.env.POST_GEN_ATTEMPTS || 3);
const requeueMs = Number(process.env.POST_GEN_REQUEUE_MS || 30000);
const staleWorkingMs = Number(process.env.POST_GEN_STALE_WORKING_MS || 10 * 60 * 1000);

async function resetStaleWorking() {
  const posts = await col("posts");
  const cutoff = new Date(Date.now() - staleWorkingMs);
  const result = await posts.updateMany(
    { status: "draft", ai_status: "working", paused_reason: null, recurrence_superseded_at: null, updated_at: { $lte: cutoff } },
    { $set: {
      ai_status: "pending",
      ai_error: "reset_stale_working",
      ai_generation_attempt_id: null,
      updated_at: new Date(),
    } },
  );
  if (result.modifiedCount) console.log(`[post-generate] reset ${result.modifiedCount} stale working -> pending`);
}

async function enqueue(postId, location) {
  if (!postId) return;
  const epoch = locationEpoch(location);
  const jobId = scopedJobId(`gen_${postId}`, epoch);
  try {
    const existing = await q.getJob(jobId);
    if (existing) {
      const state = await existing.getState().catch(() => null);
      if (state === "completed" || state === "failed") await existing.remove().catch(() => {});
      else return;
    }
    await backgroundGoogleWorkFence(location).check();
    await q.add("generate", { postId, ...(epoch && { connectionEpoch: epoch }) }, {
      jobId,
      removeOnComplete: 1000,
      removeOnFail: 1000,
      attempts,
      backoff: { type: "exponential", delay: 5000 },
    });
  } catch (error) {
    console.error("[post-generate] enqueue failed", { postId, err: error?.message || error });
  }
}

async function requeuePendingFromDb({ limit = 500 } = {}) {
  const posts = await col("posts");
  const windowHours = Number(process.env.POST_GEN_WINDOW_HOURS || 24);
  const until = new Date(Date.now() + windowHours * 60 * 60 * 1000);
  const cursor = posts.find(
    { status: "draft", ai_status: "pending", paused_reason: null, recurrence_superseded_at: null, planned_for: { $lte: until } },
    { projection: { id: 1, user_id: 1, location_id: 1, _id: 0 } },
  ).limit(limit);
  let count = 0;
  while (await cursor.hasNext()) {
    const post = await cursor.next();
    const id = String(post?.id || "").trim();
    if (!id) continue;
    try {
      const location = await requireUserLocationAccess(post.user_id, post.location_id, {
        provider: "google", requireProviderBinding: true, requireCanonicalSelection: true, backgroundGoogleWork: true,
      });
      await enqueue(id, location);
      count += 1;
    } catch (error) {
      if (!error.status) throw error;
    }
  }
  if (count) console.log(`[post-generate] ensured jobs for ${count} pending posts`);
}

new Worker("post-generate", (job) => processPostGenerationJob(job.data, {
  finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts || 1),
}), {
  connection: q.opts.connection,
  concurrency,
});

resetStaleWorking().then(() => requeuePendingFromDb()).catch((error) =>
  console.error("[post-generate] boot heal failed:", error));

setInterval(() => {
  resetStaleWorking().then(() => requeuePendingFromDb()).catch((error) =>
    console.error("[post-generate] interval heal failed:", error));
}, requeueMs);
