import "../startup/env.js";
import { Worker } from "bullmq";
import { col } from "../lib/mongo.js";
import { connection } from "../lib/queues.js";
import { PASSWORD_RESET_QUEUE } from "../lib/passwordResetQueue.js";
import { auditFailure, auditSuccess } from "../services/auditLog.js";
import { sendEmail } from "../services/mailer.js";
import { deliverPasswordReset } from "../services/passwordReset.js";

export const passwordResetWorker = new Worker(PASSWORD_RESET_QUEUE, async (job) => {
  const context = { jobId: job.id };
  let outcome;
  try {
    outcome = await deliverPasswordReset(job.data, {
      users: await col("users"),
      sendEmail: async (message) => {
        console.info("[password-reset] submitting email to SMTP", context);
        try {
          await sendEmail(message);
          console.info("[password-reset] SMTP accepted the email", context);
        } catch (error) {
          // The mailer returns fixed codes and reasons, with no provider response or payload.
          console.error("[password-reset] SMTP submission failed", {
            ...context,
            code: error?.code ?? "smtp_delivery_unknown",
            reason: error?.reason,
          });
          throw error;
        }
      },
    });
  } catch (error) {
    if (error?.message === "reset_url_invalid") {
      console.error("[password-reset] invalid APP_URL for reset links", context);
    }
    await auditFailure(null, "auth.password_reset.delivery", { metadata: { outcome: "failed" } });
    throw new Error("password_reset_delivery_failed");
  }
  if (outcome === "skipped") {
    console.info("[password-reset] skipped before SMTP submission", context);
  }
  const audit = ["rejected", "delivery_unknown"].includes(outcome) ? auditFailure : auditSuccess;
  await audit(null, "auth.password_reset.delivery", { metadata: { outcome } });
}, { connection, concurrency: 2, maxStalledCount: 0 });

passwordResetWorker.on("failed", (job) => console.error("[password-reset] delivery job failed", { jobId: job?.id }));
passwordResetWorker.on("error", () => console.error("[password-reset] worker unavailable"));
