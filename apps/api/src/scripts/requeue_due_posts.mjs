import "../startup/env.js";
import { col } from "../lib/mongo.js";
import { makeQueue } from "../lib/queues.js";
import { googleWorkFence, locationEpoch, scopedJobId } from "../services/googleConnection.js";
import { requireUserLocationAccess } from "../services/ownership.js";

const WINDOW_HOURS = Number(process.env.REQUEUE_WINDOW_HOURS || 24);
const LIMIT = Number(process.env.REQUEUE_LIMIT || 200);

const until = new Date(Date.now() + WINDOW_HOURS * 60 * 60 * 1000);

const posts = await col("posts");
const q = makeQueue("post-generate");

const rows = await posts.find(
  { status: "draft", ai_status: "pending", paused_reason: null, recurrence_superseded_at: null, planned_for: { $lte: until } },
  { projection: { _id: 0, id: 1, user_id: 1, location_id: 1 } },
).limit(LIMIT).toArray();

let enqueued = 0;
for (const row of rows) {
  const postId = String(row.id || "").trim();
  if (!postId) continue;
  try {
    const location = await requireUserLocationAccess(row.user_id, row.location_id, {
      provider: "google", requireProviderBinding: true, requireCanonicalSelection: true,
    });
    await googleWorkFence(location).check();
    const epoch = locationEpoch(location);
    await q.add("generate", { postId, ...(epoch && { connectionEpoch: epoch }) }, {
      jobId: scopedJobId(`gen_${postId}`, epoch),
      removeOnComplete: 1000,
      removeOnFail: 1000,
    });
    enqueued += 1;
  } catch (error) {
    if (!error.status) throw error;
  }
}

console.log(`enqueued ${enqueued} due posts (<= ${until.toISOString()})`);
await q.close();
process.exit(0);
