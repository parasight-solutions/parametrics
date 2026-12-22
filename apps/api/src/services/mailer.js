import nodemailer from "nodemailer";
import { validEmail } from "./accountCredentials.js";

function mailError(code, reason) {
  return Object.assign(new Error(code), { code, reason });
}

function smtpFailureReason(error) {
  switch (error?.code) {
    case "EAUTH": return "authentication_failed";
    case "EDNS": return "dns_failed";
    case "ECONNECTION":
    case "ESOCKET": return "connection_failed";
    case "ETIMEDOUT": return "timed_out";
    case "ETLS": return "tls_failed";
    default: return Number(error?.responseCode) >= 400 ? "server_rejected" : undefined;
  }
}

export function readMailConfig(env = process.env) {
  const host = env.SMTP_HOST?.trim();
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS;
  const name = env.MAIL_FROM_NAME?.trim();
  const port = Number(env.SMTP_PORT);
  const secure = env.SMTP_SECURE === "true";
  if (!host || /\s/.test(host) || !user || !validEmail(user.toLowerCase()) ||
      !pass?.trim() || !name || /[\r\n]/.test(name) ||
      !/^\d+$/.test(env.SMTP_PORT ?? "") || port < 1 || port > 65535 ||
      !["true", "false"].includes(env.SMTP_SECURE) ||
      (port === 465 && !secure) || (port === 587 && secure)) {
    throw mailError("smtp_configuration_invalid");
  }
  return { host, port, secure, user, pass, name };
}

export function createMailer({ env = process.env, createTransport = nodemailer.createTransport } = {}) {
  let transport;
  let sender;
  function getTransport() {
    if (!transport) {
      const { host, port, secure, user, pass, name } = readMailConfig(env);
      sender = { name, address: user };
      try {
        transport = createTransport({
          host, port, secure, requireTLS: !secure, auth: { user, pass },
          connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000,
          logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
        });
      } catch {
        throw mailError("smtp_configuration_invalid");
      }
    }
    return transport;
  }

  return {
    async sendEmail({ to, subject, html, text }) {
      if (typeof to !== "string" || !validEmail(to.toLowerCase())) throw mailError("smtp_recipient_invalid");
      const smtp = getTransport();
      let info;
      try {
        info = await smtp.sendMail({ from: sender, to: { address: to }, subject, html, text });
      } catch (error) {
        // A disconnect after DATA can leave acceptance unknown. Keep that link valid.
        const rejected = Number(error?.responseCode) >= 400 || error?.code === "EAUTH";
        throw mailError(rejected ? "smtp_delivery_rejected" : "smtp_delivery_unknown", smtpFailureReason(error));
      }
      if (!info?.accepted?.some((address) =>
        typeof address === "string" && address.toLowerCase() === to.toLowerCase())) {
        throw mailError("smtp_delivery_rejected");
      }
    },
    async verify() {
      const smtp = getTransport();
      try {
        await smtp.verify();
      } catch (error) {
        throw mailError("smtp_verification_failed", smtpFailureReason(error));
      }
    },
  };
}

export const { sendEmail, verify: verifyMail } = createMailer();
