// apps/api/src/jobs/scheduler.js
import "../startup/env.js";
import cron from "node-cron";
import { col } from "../lib/mongo.js";
import { makeQueue } from "../lib/queues.js";
import { checkRecurringPublication, tickScheduledRecurrence } from "../services/scheduledRecurrence.js";
import { enqueueGenerate } from "../services/recurrencePlanner.js";
import { fenceGoogleWrites, googleWorkFence, locationEpoch, scopedJobId } from "../services/googleConnection.js";
import { recoverGoogleWork } from "../services/googleWorkRecovery.js";
import { requireUserLocationAccess } from "../services/ownership.js";

const q = makeQueue("post-publish");
const JOB_ID = (postId) => `publish_${postId}`;
const aiReady = { $or: [{ ai_status: "done" }, { ai_status: null }] };

console.log("Scheduler booted (DB poller)");

let recurrenceTickRunning = false;
async function runRecurrenceTick() {
  if (recurrenceTickRunning) return;
  recurrenceTickRunning = true;
  try {
    await recoverGoogleWork().catch((error) =>
      console.error("[scheduler] Google work recovery failed", error?.code || error?.name));
    await tickScheduledRecurrence({ enqueue: (postId, epoch) => {
      if (q.opts.connection.status !== "ready") throw new Error("Redis unavailable");
      return enqueueGenerate(postId, epoch);
    } });
  } catch (error) {
    console.error("[scheduler] recurrence tick failed", error?.code || error?.name);
  } finally {
    recurrenceTickRunning = false;
  }
}

async function enqueuePublication(post, location) {
  // The queued-post scan below retries Redis dispatch without bypassing the
  // worker's publish claim or replacing an existing BullMQ job.
  if (q.opts.connection.status !== "ready") return;
  const epoch = locationEpoch(location);
  await googleWorkFence(location).check();
  return q.add("scheduled-publish", { postId: post.id, userId: post.user_id, ...(epoch && { connectionEpoch: epoch }) }, {
    jobId: scopedJobId(JOB_ID(post.id), epoch), attempts: 5, backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 1000, removeOnFail: 1000,
  }).catch((error) => console.error("[scheduler] recurrence publish enqueue failed", { postId: post.id, code: error?.code }));
}

function publishingLocation(post) {
  return requireUserLocationAccess(post.user_id, post.location_id, {
    provider: "google", requireProviderBinding: true, requireCanonicalSelection: true,
  });
}

cron.schedule("* * * * *", runRecurrenceTick);
void runRecurrenceTick();

// Every minute: scheduled -> queued (ONLY if AI is done)
cron.schedule("* * * * *", async () => {
  try {
    const posts = await col("posts");
    const now = new Date();
    const recovering = await posts.find({
      status: "queued", paused_reason: null, scheduled_at: { $type: "date", $lte: now }, ...aiReady,
    }).sort({ scheduled_at: 1 }).limit(50).toArray();
    for (const post of recovering) {
      try {
        const location = await publishingLocation(post);
        const fence = googleWorkFence(location);
        if (await checkRecurringPublication(fenceGoogleWrites(posts, fence), post, now)) await enqueuePublication(post, location);
      } catch (error) {
        if (!error.status) console.error("[scheduler] queued publish check failed", error?.code || error?.name);
      }
    }

    const due = await posts.find({
      status: "scheduled", paused_reason: null, scheduled_at: { $lte: now }, ...aiReady,
    }).sort({ scheduled_at: 1 }).limit(50).toArray();

    for (const post of due) {
      if (typeof post.id !== "string" || !post.id.trim() || typeof post.user_id !== "string" || !post.user_id.trim()) continue;
      try {
        const location = await publishingLocation(post);
        const fence = googleWorkFence(location);
        if (!await checkRecurringPublication(fenceGoogleWrites(posts, fence), post, now) || q.opts.connection.status !== "ready") continue;
        const jobId = scopedJobId(JOB_ID(post.id), locationEpoch(location));
        const existing = await q.getJob(jobId);
        if (existing && ["completed", "failed"].includes(await existing.getState())) await existing.remove();
        const updated = await fence.commit((session) => posts.updateOne(
          { _id: post._id, id: post.id, user_id: post.user_id, status: "scheduled", paused_reason: null, scheduled_at: post.scheduled_at, ...aiReady },
          { $set: { status: "queued", updated_at: new Date() } }, { session },
        ));
        if (updated.modifiedCount) await enqueuePublication(post, location);
      } catch (error) {
        if (!error.status) console.error("[scheduler] enqueue failed", { postId: post.id, code: error?.code || error?.name });
      }
    }
  } catch (error) {
    console.error("[scheduler] publish tick failed", error?.code || error?.name);
  }
});
