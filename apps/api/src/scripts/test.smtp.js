import "../startup/env.js";
import { parseArgs } from "node:util";
import { validEmail } from "../services/accountCredentials.js";
import { sendEmail, verifyMail } from "../services/mailer.js";

try {
  const { values: { to } } = parseArgs({
    options: { to: { type: "string" } },
  });
  if (!to || !validEmail(to.toLowerCase())) throw Object.assign(new Error(), { code: "smtp_recipient_invalid" });
  await verifyMail();
  await sendEmail({
    to,
    subject: "ParaMetrics SMTP test",
    text: "ParaMetrics submitted this test message to the configured SMTP server.",
    html: "<p>ParaMetrics submitted this test message to the configured SMTP server.</p>",
  });
  console.log("SMTP accepted the test message.");
} catch (error) {
  console.error("SMTP test failed", { code: error?.code ?? "smtp_test_failed", reason: error?.reason });
  process.exitCode = 1;
}
