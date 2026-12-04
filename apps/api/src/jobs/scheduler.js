// apps/api/src/jobs/scheduler.js
import "../startup/env.js";
import cron from "node-cron";
import { col } from "../lib/mongo.js";
import { makeQueue } from "../lib/queues.js";
import { checkRecurringPublication, tickScheduledRecurrence } from "../services/scheduledRecurrence.js";
import { enqueueGenerate } from "../services/recurrencePlanner.js";

const q = makeQueue("post-publish");
const JOB_ID = (postId) => `publish_${postId}`;
const aiReady = { $or: [{ ai_status: "done" }, { ai_status: null }] };

console.log("Scheduler booted (DB poller)");

let recurrenceTickRunning = false;
async function runRecurrenceTick() {
  if (recurrenceTickRunning) return;
  recurrenceTickRunning = true;
  try {
    await tickScheduledRecurrence({ enqueue: (postId) => {
      if (q.opts.connection.status !== "ready") throw new Error("Redis unavailable");
      return enqueueGenerate(postId);
    } });
  } catch (error) {
    console.error("[scheduler] recurrence tick failed", error?.code || error?.name);
  } finally {
    recurrenceTickRunning = false;
  }
}

function enqueueRecurringPublication(post) {
  // The queued-post scan below retries Redis dispatch without bypassing the
  // worker's publish claim or replacing an existing BullMQ job.
  if (q.opts.connection.status !== "ready") return;
  q.add("scheduled-publish", { postId: post.id, userId: post.user_id }, {
    jobId: JOB_ID(post.id), attempts: 5, backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 1000, removeOnFail: 1000,
  }).catch((error) => console.error("[scheduler] recurrence publish enqueue failed", { postId: post.id, code: error?.code }));
}

cron.schedule("* * * * *", runRecurrenceTick);
void runRecurrenceTick();

// Every minute: scheduled -> queued (ONLY if AI is done)
cron.schedule("* * * * *", async () => {
  const posts = await col("posts");
  const now = new Date();
  const recovering = await posts.find({
    status: "queued", recurrence_revision: { $type: "number" },
    recurrence_user_edited_at: null, scheduled_at: { $lte: now }, ai_status: "done",
  }).sort({ scheduled_at: 1 }).limit(50).toArray();
  for (const post of recovering) {
    if (await checkRecurringPublication(posts, post, now)) enqueueRecurringPublication(post);
  }

  const due = await posts
    .find({
      status: "scheduled",
      scheduled_at: { $lte: now },
      ...aiReady,
    })
    .sort({ scheduled_at: 1 })
    .limit(50)
    .toArray();

  for (const p of due) {
    if (typeof p.id !== "string" || !p.id.trim() || typeof p.user_id !== "string" || !p.user_id.trim()) continue;
    if (!await checkRecurringPublication(posts, p, now)) continue;
    const updated = await posts.updateOne(
      { _id: p._id, id: p.id, user_id: p.user_id, status: "scheduled", scheduled_at: p.scheduled_at, ...aiReady },
      { $set: { status: "queued", updated_at: new Date() } }
    );
    if (!updated.modifiedCount) continue;
    if (p.recurrence_revision && !p.recurrence_user_edited_at) {
      enqueueRecurringPublication(p);
      continue;
    }

    const jobId = JOB_ID(p.id);

    try {
      const existing = await q.getJob(jobId);
      if (existing) await existing.remove();

      await q.add(
        "scheduled-publish",
        { postId: p.id, userId: p.user_id },
        {
          jobId,
          attempts: 5,
          backoff: { type: "exponential", delay: 2000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        }
      );
    } catch (e) {
      console.error("[scheduler] enqueue failed", { postId: p.id, err: e?.message || e });
    }
  }
});
