import { Router } from "express";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";

import { col } from "../lib/mongo.js";
import { authenticate as defaultAuthenticate } from "../middleware/auth.js";
import { authRateLimit, registrationRateLimit, sendRateLimited } from "../middleware/rateLimit.js";
import { auditFailure as defaultAuditFailure, auditSuccess as defaultAuditSuccess } from "../services/auditLog.js";
import {
  clearSessionCookie as defaultClearSessionCookie,
  createSession as defaultCreateSession,
  readSessionToken as defaultReadSessionToken,
  resolveSession as defaultResolveSession,
  revokeSession as defaultRevokeSession,
  setSessionCookie as defaultSetSessionCookie,
} from "../services/authSessions.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import { publicUser, validateProfile } from "../services/userProfile.js";
import { findAccountsByEmail, isDuplicateEmail, newPasswordError, normalizeEmail, validEmail } from "../services/accountCredentials.js";
import { consumePasswordReset, RESET_PASSWORD_REUSED, validResetToken } from "../services/passwordReset.js";

function hasFields(body, fields) {
  return body && typeof body === "object" && !Array.isArray(body) &&
    Object.keys(body).length === fields.length && fields.every((field) => Object.hasOwn(body, field));
}

function resetError(res, statusCode, code, message, field) {
  return sendError(res, { statusCode, message, errors: [{ code, message, field }] });
}

const registrationFields = new Set(["first_name", "last_name", "email", "password"]);

function registrationInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => !registrationFields.has(key))) {
    throw new Error("Enter a valid registration request.");
  }
  let names;
  const problems = [];
  try {
    names = validateProfile({
      first_name: body.first_name,
      ...(Object.hasOwn(body, "last_name") && { last_name: body.last_name }),
    });
  } catch (error) {
    if (!error.problems) throw error;
    problems.push(...error.problems);
  }
  const email = normalizeEmail(body.email);
  if (!validEmail(email)) problems.push({ field: "email", message: "Enter a valid email address." });
  const passwordError = newPasswordError(body.password);
  if (passwordError) problems.push({ field: "password", message: passwordError });
  if (problems.length) throw Object.assign(new Error(problems[0].message), { problems });
  const { first_name, last_name = null } = names;
  return { first_name, last_name, email };
}

export function createAuthRouter({
  getUsers = () => col("users"),
  comparePassword = bcrypt.compare,
  hashPassword = bcrypt.hash,
  createSession = defaultCreateSession,
  resolveSession = defaultResolveSession,
  revokeSession = defaultRevokeSession,
  readSessionToken = defaultReadSessionToken,
  setSessionCookie = defaultSetSessionCookie,
  clearSessionCookie = defaultClearSessionCookie,
  auditSuccess = defaultAuditSuccess,
  auditFailure = defaultAuditFailure,
  authenticate = defaultAuthenticate,
  loadResetQueue = () => import("../lib/passwordResetQueue.js"),
  consumeReset = consumePasswordReset,
} = {}) {
  const router = Router();

  async function auditReset(req, action, record, details) {
    try {
      await record(req, action, { target_type: "user", ...details });
    } catch {
      console.error("[password-reset] audit delivery failed");
    }
  }

  async function limitReset(req, res, action, email) {
    const queue = await loadResetQueue();
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    const retryAfterSeconds = await queue.checkPasswordResetLimit(action, ip, email);
    if (retryAfterSeconds > 0) {
      sendRateLimited(res, { retryAfterSeconds });
      return null;
    }
    return queue;
  }

  router.post("/forgot-password", async (req, res) => {
    const action = "auth.password_reset.request";
    const requestedAt = Date.now();
    const email = normalizeEmail(req.body?.email);
    const reject = (reason) => auditReset(req, action, auditFailure, { metadata: { reason } });
    const validBody = hasFields(req.body, ["email"]);
    if (!validBody || !validEmail(email)) {
      await reject("invalid_request");
      return resetError(res, 400, "invalid_password_reset_request", "Enter a valid email address.", validBody ? "email" : undefined);
    }
    try {
      const queue = await limitReset(req, res, "forgot", email);
      if (!queue) return reject("rate_limited");
      await queue.enqueuePasswordReset({ email, requestedAt, requestId: randomUUID() });
    } catch {
      await reject("unavailable");
      return resetError(res, 503, "password_reset_unavailable", "Password reset is temporarily unavailable. Try again later.");
    }
    await auditReset(req, action, auditSuccess);
    return sendSuccess(res, {
      data: null,
      message: "If an account exists for this email address, password reset instructions will be sent.",
    });
  });

  router.post("/reset-password", async (req, res) => {
    const action = "auth.password_reset.consume";
    const { token, newPassword } = req.body ?? {};
    const reject = (reason) => auditReset(req, action, auditFailure, { metadata: { reason } });
    if (!hasFields(req.body, ["token", "newPassword"]) || !validResetToken(token)) {
      await reject("invalid_request");
      return resetError(res, 400, "invalid_password_reset_request", "The reset request is invalid.");
    }
    const passwordError = newPasswordError(newPassword);
    if (passwordError) {
      await reject("invalid_request");
      return resetError(res, 400, "invalid_password_reset_request", passwordError, "newPassword");
    }
    try {
      if (!await limitReset(req, res, "reset")) return reject("rate_limited");
    } catch {
      await reject("unavailable");
      return resetError(res, 503, "password_reset_unavailable", "Password reset is temporarily unavailable. Try again later.");
    }
    let user;
    try {
      user = await consumeReset({ token, newPassword }, { users: await getUsers(), hashPassword, comparePassword });
    } catch {
      await reject("server_error");
      return resetError(res, 500, "server_error", "Unable to reset your password. Try again later.");
    }
    if (user === RESET_PASSWORD_REUSED) {
      await reject("password_reused");
      return resetError(res, 400, "password_reused", "Choose a different password.", "newPassword");
    }
    if (!user) {
      await reject("invalid_token");
      return resetError(res, 400, "invalid_or_expired_reset_token", "This password reset link is invalid or has expired.");
    }
    clearSessionCookie(res);
    await auditReset(req, action, auditSuccess, { target_id: user.id });
    return sendSuccess(res, { data: null, message: "Password reset successfully. Please sign in." });
  });

  router.post("/register", registrationRateLimit, async (req, res) => {
    // Audit delivery cannot change the outcome of a completed registration.
    async function audit(record, details) {
      try {
        await record(req, "auth.register", { target_type: "user", ...details });
      } catch {
        console.error("[auth/register] audit delivery failed");
      }
    }
    async function reject(statusCode, code, message, problems = [{ message }]) {
      await audit(auditFailure, { metadata: { reason: code } });
      return sendError(res, { statusCode, message, errors: problems.map((problem) => ({ ...problem, code })) });
    }
    const duplicate = () => {
      const message = "An account already uses this email. Please sign in.";
      return reject(409, "email_already_registered", message, [{ field: "email", message }]);
    };

    let input;
    try {
      input = registrationInput(req.body);
    } catch (error) {
      return reject(400, "invalid_registration", error.message, error.problems);
    }
    try {
      const users = await getUsers();
      if ((await findAccountsByEmail(users, input.email)).length) return duplicate();
      const now = new Date();
      const user = {
        ...input,
        id: randomUUID(),
        full_name: [input.first_name, input.last_name].filter(Boolean).join(" "),
        normalized_email: input.email,
        password: await hashPassword(req.body.password, 10),
        role: "individual",
        status: "active",
        created_at: now,
        updated_at: now,
      };
      await users.insertOne(user);
      await audit(auditSuccess, { target_id: user.id });
      return sendSuccess(res, { statusCode: 201, data: null, message: "Registration successful. Please sign in." });
    } catch (error) {
      if (isDuplicateEmail(error)) return duplicate();
      console.error("[auth/register] registration failed");
      return reject(500, "server_error", "Unable to register. Please try again.");
    }
  });

  router.post("/login", authRateLimit, async (req, res) => {
    try {
      const { email, password } = req.body || {};
      const missingEmail = typeof email !== "string" || !email.trim();
      const missingPassword = typeof password !== "string" || !password;
      if (missingEmail || missingPassword) {
        await auditFailure(req, "auth.login", {
          target_type: "user",
          metadata: {
            email: normalizeEmail(email) || null,
            reason: "missing_credentials",
          },
        });
        return sendError(res, {
          statusCode: 400,
          message: "Email and password are required",
          errors: [
            ...(missingEmail ? [{ field: "email", code: "bad_request", message: "Enter your email address" }] : []),
            ...(missingPassword ? [{ field: "password", code: "bad_request", message: "Enter your password" }] : []),
          ],
        });
      }

      const normalized = normalizeEmail(email);
      const users = await getUsers();
      const matches = await findAccountsByEmail(users, normalized);
      const user = matches.length === 1 ? matches[0] : null;

      if (!user || !user.password || !(await comparePassword(password, user.password))) {
        await auditFailure(req, "auth.login", {
          target_type: "user",
          target_id: user?.id,
          metadata: { email: normalized, reason: "invalid_credentials" },
        });
        return sendError(res, {
          statusCode: 401,
          message: "Invalid email or password",
          errors: [{ code: "invalid", message: "Invalid email or password" }],
        });
      }

      const currentToken = readSessionToken(req);
      if (currentToken) await revokeSession(currentToken);

      const userData = publicUser(user);
      const rawSession = await createSession(userData.id, user.password_session_version ?? null);
      setSessionCookie(res, rawSession);

      await auditSuccess(req, "auth.login", {
        actor_user_id: userData.id,
        actor_role: userData.role,
        target_type: "user",
        target_id: userData.id,
        metadata: { email: normalized },
      });

      return sendSuccess(res, { data: { user: userData }, message: "Login successful" });
    } catch (error) {
      console.error("[auth/login] error", error);
      return sendError(res, {
        statusCode: 500,
        message: "Unable to log in",
        errors: [{ code: "server_error", message: "Unable to log in" }],
      });
    }
  });

  router.get("/session", authenticate, async (req, res) => {
    try {
      const users = await getUsers();
      const user = await users.findOne({ id: String(req.user.user_id) });
      if (!user) return sendError(res, {
        statusCode: 401,
        message: "Authentication required",
        errors: [{ code: "unauthorized", message: "Authentication required" }],
      });
      return sendSuccess(res, {
        data: { user: publicUser(user) },
        message: "Session restored",
      });
    } catch (error) {
      console.error("[auth/session] error", error);
      return sendError(res, {
        statusCode: 500,
        message: "Unable to restore session",
        errors: [{ code: "server_error", message: "Unable to restore session" }],
      });
    }
  });

  router.post("/logout", async (req, res) => {
    const rawToken = readSessionToken(req);
    let session = null;

    try {
      if (rawToken) {
        session = await resolveSession(rawToken);
        await revokeSession(rawToken);
      }

      if (session?.user_id || req.user?.user_id) {
        await auditSuccess(req, "auth.logout", {
          actor_user_id: req.user?.user_id || session.user_id,
          actor_role: req.user?.role,
          target_type: "user",
          target_id: req.user?.user_id || session.user_id,
        });
      }
    } catch (error) {
      console.error("[auth/logout] error", error);
    } finally {
      clearSessionCookie(res);
    }

    return res.status(204).send();
  });

  return router;
}

export const auth = createAuthRouter();
export default auth;
