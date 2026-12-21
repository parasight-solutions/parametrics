import "../startup/env.js";
import { parseArgs } from "node:util";
import { validEmail } from "../services/accountCredentials.js";
import { sendEmail, verifyMail } from "../services/mailer.js";

try {
  const { values: { to } } = parseArgs({
    options: { to: { type: "string" }, "quiet-env": { type: "boolean" } },
  });
  if (!to || !validEmail(to.toLowerCase())) throw new Error();
  await verifyMail();
  await sendEmail({
    to,
    subject: "ParaMetrics SMTP test",
    text: "ParaMetrics submitted this test message to the configured SMTP server.",
    html: "<p>ParaMetrics submitted this test message to the configured SMTP server.</p>",
  });
  console.log("SMTP accepted the test message.");
} catch {
  console.error("SMTP test failed. Check the recipient and SMTP configuration.");
  process.exitCode = 1;
}
