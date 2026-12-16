import { Router } from "express";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";

import { col } from "../lib/mongo.js";
import { authenticate as defaultAuthenticate } from "../middleware/auth.js";
import { authRateLimit, registrationRateLimit } from "../middleware/rateLimit.js";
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

const registrationFields = new Set(["first_name", "last_name", "email", "password"]);

function registrationInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => !registrationFields.has(key))) {
    throw new Error("Enter a valid registration request.");
  }
  const { first_name, last_name = null } = validateProfile({
    first_name: body.first_name,
    ...(Object.hasOwn(body, "last_name") && { last_name: body.last_name }),
  });
  const email = normalizeEmail(body.email);
  if (!validEmail(email)) throw new Error("Enter a valid email address.");
  const passwordError = newPasswordError(body.password);
  if (passwordError) throw new Error(passwordError);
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
} = {}) {
  const router = Router();

  router.post("/register", registrationRateLimit, async (req, res) => {
    // Audit delivery cannot change the outcome of a completed registration.
    async function audit(record, details) {
      try {
        await record(req, "auth.register", { target_type: "user", ...details });
      } catch {
        console.error("[auth/register] audit delivery failed");
      }
    }
    async function reject(statusCode, code, message) {
      await audit(auditFailure, { metadata: { reason: code } });
      return sendError(res, { statusCode, message, errors: [{ code, message }] });
    }
    const duplicate = () => reject(409, "email_already_registered", "An account already uses this email. Please sign in.");

    let input;
    try {
      input = registrationInput(req.body);
    } catch (error) {
      return reject(400, "invalid_registration", error.message);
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
      if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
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
          errors: [{ code: "bad_request", message: "Email and password are required" }],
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
