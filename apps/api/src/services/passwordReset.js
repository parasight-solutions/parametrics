import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { isActiveUser } from "../middleware/auth.js";
import { findAccountsByEmail, normalizeEmail, validEmail } from "./accountCredentials.js";
import { publicUser } from "./userProfile.js";
import { passwordResetEmail } from "../templates/emails/passwordReset.js";

export const RESET_WINDOW_MS = 15 * 60 * 1000;
export const RESET_PASSWORD_REUSED = Symbol("password_reused");
export const hashResetValue = (value) => createHash("sha256").update(value).digest("hex");

export function validResetToken(value) {
  // The final character has two zero padding bits for a 32-byte base64url value.
  return typeof value === "string" && value.length === 43 && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value);
}

export function resetLink(token, env = process.env) {
  let base;
  try {
    base = new URL(env.APP_URL);
  } catch {
    throw new Error("reset_url_invalid");
  }
  if (!["http:", "https:"].includes(base.protocol) ||
      (env.NODE_ENV === "production" && base.protocol !== "https:") ||
      base.username || base.password || base.pathname !== "/" || base.href !== `${base.origin}/`) {
    throw new Error("reset_url_invalid");
  }
  const url = new URL("/reset-password", base);
  url.searchParams.set("token", token);
  return url.href;
}

function canReset(user) {
  if (!isActiveUser(user)) return false;
  const { authMethods } = publicUser(user);
  return authMethods.password || canSetFirstPassword(user, authMethods.google);
}

export function canSetFirstPassword(user, googleLinked) {
  return googleLinked && (user.password == null || user.password === "");
}

export function passwordCredentialFilter(user) {
  return {
    ...(user._id != null && { _id: user._id }),
    id: user.id,
    // MongoDB null matches both missing and null fields. Empty strings match separately.
    password: user.password ?? null,
    ...(!user.password && { oauth_provider: user.oauth_provider, oauth_sub: user.oauth_sub }),
    password_session_version: user.password_session_version ?? null,
    status: { $eq: user.status ?? null },
    disabled: { $ne: true },
    deleted: { $ne: true },
  };
}

export async function deliverPasswordReset({ email, requestedAt, requestId }, {
  users, sendEmail, buildLink = resetLink, now = Date.now, generate = randomBytes,
}) {
  const issuedAt = now();
  if (!Number.isSafeInteger(requestedAt) || requestedAt > issuedAt ||
      issuedAt - requestedAt >= RESET_WINDOW_MS ||
      typeof requestId !== "string" || !/^[0-9a-f-]{36}$/i.test(requestId) ||
      typeof email !== "string" || !validEmail(email)) return "skipped";

  const matches = await findAccountsByEmail(users, email, { checkLegacyCollisions: true });
  const [user] = matches;
  if (matches.length !== 1 || !canReset(user) || normalizeEmail(user.email) !== email) {
    return "skipped";
  }

  const token = generate(32).toString("base64url");
  const tokenHash = hashResetValue(token);
  const mail = passwordResetEmail(buildLink(token));
  const claimedAt = now();
  if (claimedAt - requestedAt >= RESET_WINDOW_MS) return "skipped";
  const requested = new Date(requestedAt);
  // UUID order breaks ties within the same millisecond. Keep the watermark after cleanup.
  const claim = await users.updateOne({
    ...passwordCredentialFilter(user),
    email: user.email,
    $and: [
      { $or: [{ password_changed_at: null }, { password_changed_at: { $lt: requested } }] },
      { $or: [
        { "password_reset_request.at": null },
        { "password_reset_request.at": { $lt: requested } },
        { "password_reset_request.at": requested, "password_reset_request.id": { $lt: requestId } },
      ] },
    ],
  }, {
    $set: {
      password_reset_request: { at: requested, id: requestId },
      password_reset: {
        token_hash: tokenHash,
        issued_at: new Date(claimedAt),
        expires_at: new Date(claimedAt + RESET_WINDOW_MS),
        request_id: requestId,
      },
    },
  });
  if (!claim.matchedCount) return "skipped";

  try {
    await sendEmail({ to: user.email.trim(), ...mail });
    return "accepted";
  } catch (error) {
    if (["smtp_delivery_rejected", "smtp_recipient_invalid", "smtp_configuration_invalid"].includes(error?.code)) {
      await users.updateOne({
        _id: user._id,
        "password_reset.token_hash": tokenHash,
        "password_reset.request_id": requestId,
      }, { $unset: { password_reset: "" } });
      return "rejected";
    }
    return "delivery_unknown";
  }
}

export async function consumePasswordReset({ token, newPassword }, {
  users, hashPassword = bcrypt.hash, comparePassword = bcrypt.compare, now = Date.now,
}) {
  const tokenHash = hashResetValue(token);
  const currentToken = () => ({
    "password_reset.token_hash": tokenHash,
    "password_reset.expires_at": { $gt: new Date(now()) },
  });
  const user = await users.findOne(currentToken());
  if (!canReset(user)) return null;
  if (user.password && await comparePassword(newPassword, user.password)) return RESET_PASSWORD_REUSED;

  const password = await hashPassword(newPassword, 10);
  const result = await users.updateOne({
    ...passwordCredentialFilter(user),
    ...currentToken(),
    $expr: { $gt: ["$password_reset.expires_at", "$$NOW"] },
  }, {
    $set: {
      password,
      password_session_version: randomUUID(),
      password_session_retained_hash: null,
    },
    $currentDate: { updated_at: true, password_changed_at: true },
    $unset: { password_reset: "" },
  });
  return result.matchedCount ? { id: user.id } : null;
}
