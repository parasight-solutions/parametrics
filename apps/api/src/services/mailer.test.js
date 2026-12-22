import assert from "node:assert/strict";
import test from "node:test";
import { createMailer, readMailConfig } from "./mailer.js";
import { passwordResetEmail } from "../templates/emails/passwordReset.js";

const config = {
  SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_SECURE: "true",
  SMTP_USER: "sender@example.test", SMTP_PASS: "fixture", MAIL_FROM_NAME: "ParaMetrics",
};
const message = { to: "person@example.test", subject: "Reset", html: "<p>Reset</p>", text: "Reset" };

test("mailer lazily reuses one secure transporter and accepts only the requested recipient", async () => {
  let configs = 0;
  const mailer = createMailer({
    env: config,
    createTransport(opts) {
      configs++;
      assert.equal(opts.secure, true);
      assert.equal(opts.requireTLS, false);
      assert.equal(opts.debug, false);
      assert.ok(opts.socketTimeout > 0);
      return {
        verify: async () => true,
        sendMail: async (data) => {
          assert.deepEqual(data.from, { name: "ParaMetrics", address: config.SMTP_USER });
          assert.deepEqual(data.to, { address: message.to });
          return { accepted: [message.to] };
        },
      };
    },
  });
  assert.equal(configs, 0);
  await mailer.verify();
  await mailer.sendEmail(message);
  await mailer.sendEmail(message);
  assert.equal(configs, 1);
});

test("submission enforces STARTTLS and sanitizes rejected or uncertain SMTP results", async () => {
  const env = { ...config, SMTP_PORT: "587", SMTP_SECURE: "false" };
  assert.throws(() => readMailConfig({ ...env, SMTP_SECURE: "true" }), { code: "smtp_configuration_invalid" });
  assert.throws(() => readMailConfig({ ...env, SMTP_PORT: "587.0" }), { code: "smtp_configuration_invalid" });
  assert.throws(() => readMailConfig({ ...env, SMTP_PASS: "" }), { code: "smtp_configuration_invalid" });
  let outcome = async () => ({ accepted: [] });
  const mailer = createMailer({ env, createTransport: (opts) => {
    assert.equal(opts.requireTLS, true);
    assert.equal(opts.secure, false);
    return { sendMail: () => outcome(), verify: () => outcome() };
  } });
  await assert.rejects(mailer.sendEmail(message), { code: "smtp_delivery_rejected", message: "smtp_delivery_rejected" });
  outcome = async () => { throw Object.assign(new Error("private SMTP response"), { responseCode: 550 }); };
  await assert.rejects(mailer.sendEmail(message), { message: "smtp_delivery_rejected", reason: "server_rejected" });
  outcome = async () => { throw Object.assign(new Error("private SMTP response"), { code: "EAUTH" }); };
  await assert.rejects(mailer.sendEmail(message), { message: "smtp_delivery_rejected", reason: "authentication_failed" });
  await assert.rejects(mailer.verify(), { message: "smtp_verification_failed", reason: "authentication_failed" });
  outcome = async () => { throw new Error("private connection details"); };
  await assert.rejects(mailer.sendEmail(message), { message: "smtp_delivery_unknown" });
});

test("reset email escapes its link and includes a plain text alternative", () => {
  const url = 'https://example.test/reset-password?token=fake&x="quoted"';
  const mail = passwordResetEmail(url);
  assert.match(mail.html, /&amp;x=&quot;quoted&quot;/);
  assert.ok(mail.text.includes(url));
  assert.match(mail.text, /15 minutes/);
});
