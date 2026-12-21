import "../startup/env.js";
import { Worker } from "bullmq";
import { col } from "../lib/mongo.js";
import { connection } from "../lib/queues.js";
import { PASSWORD_RESET_QUEUE } from "../lib/passwordResetQueue.js";
import { auditFailure, auditSuccess } from "../services/auditLog.js";
import { sendEmail } from "../services/mailer.js";
import { deliverPasswordReset } from "../services/passwordReset.js";

export const passwordResetWorker = new Worker(PASSWORD_RESET_QUEUE, async (job) => {
  let outcome;
  try {
    outcome = await deliverPasswordReset(job.data, { users: await col("users"), sendEmail });
  } catch {
    await auditFailure(null, "auth.password_reset.delivery", { metadata: { outcome: "failed" } });
    throw new Error("password_reset_delivery_failed");
  }
  const audit = ["rejected", "delivery_unknown"].includes(outcome) ? auditFailure : auditSuccess;
  await audit(null, "auth.password_reset.delivery", { metadata: { outcome } });
}, { connection, concurrency: 2, maxStalledCount: 0 });

passwordResetWorker.on("failed", () => console.error("[password-reset] delivery job failed"));
passwordResetWorker.on("error", () => console.error("[password-reset] worker unavailable"));
