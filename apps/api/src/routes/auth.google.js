// apps/api/src/routes/auth.google.js
import { Router } from "express";
import { sendError } from "../utils/apiResponse.js";
import crypto from "crypto";
import { config } from "../config.js";
import { signJwt, verifyJwt } from "../lib/jwt.js";
import { col } from "../lib/mongo.js";
import { oauthRateLimit } from "../middleware/rateLimit.js";
import { auditFailure, auditSuccess } from "../services/auditLog.js";
import { findAccountsByEmail, isDuplicateEmail, normalizeEmail, validEmail } from "../services/accountCredentials.js";
import { isAllowedCorsOrigin } from "../lib/corsConfig.js";
import {
  createSession,
  readSessionToken,
  revokeSession,
  setSessionCookie,
} from "../services/authSessions.js";

const AUTH_BASE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo";
const SCOPES = "openid email profile";

function cleanStr(value, max = 500) {
  const v = String(value ?? "").trim();
  if (!v) return "";
  return v.length > max ? v.slice(0, max) : v;
}

function appUrl() {
  return cleanStr(process.env.APP_URL || "http://localhost:5000", 500).replace(/\/+$/, "");
}

function redirectUri() {
  return (
    cleanStr(process.env.GOOGLE_OIDC_REDIRECT_URI, 500) ||
    `http://localhost:${config.port}/api/v1/auth/google/callback`
  );
}

function loginReturnUrl(returnOrigin) {
  if (returnOrigin === undefined) return `${appUrl()}/signin`;
  if (typeof returnOrigin !== "string") return null;
  let origin;
  try {
    origin = new URL(returnOrigin).origin;
  } catch {
    return null;
  }
  return returnOrigin === origin && isAllowedCorsOrigin(origin) ? `${origin}/signin` : null;
}

function buildAuthUrl(returnUrl) {
  const state = signJwt(
    { r: returnUrl },
    { expiresIn: "10m" }
  );

  const params = new URLSearchParams({
    client_id: cleanStr(process.env.GOOGLE_OIDC_CLIENT_ID, 500),
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES,
    prompt: "select_account",
    state,
  });

  return `${AUTH_BASE}?${params.toString()}`;
}

async function exchangeCodeForTokens(code) {
  const body = new URLSearchParams({
    code: String(code),
    client_id: cleanStr(process.env.GOOGLE_OIDC_CLIENT_ID, 500),
    client_secret: cleanStr(process.env.GOOGLE_OIDC_CLIENT_SECRET, 500),
    redirect_uri: redirectUri(),
    grant_type: "authorization_code",
  });

  const tokRes = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!tokRes.ok) throw new Error("google_token_exchange_failed");

  return tokRes.json();
}

async function verifyGoogleIdToken(idToken) {
  const infoRes = await fetch(
    `${TOKENINFO_URL}?id_token=${encodeURIComponent(idToken)}`
  );

  if (!infoRes.ok) throw new Error("google_id_token_invalid");

  const info = await infoRes.json();
  const expectedAud = cleanStr(process.env.GOOGLE_OIDC_CLIENT_ID, 500);

  if (info.aud !== expectedAud) {
    throw new Error("google_token_aud_mismatch");
  }

  if (typeof info.sub !== "string" || !info.sub.trim() || info.sub.length > 200) {
    throw new Error("google_token_invalid_subject");
  }

  return info;
}

class GoogleAccountError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function accountConflict() {
  return new GoogleAccountError(409, "google_account_conflict",
    "Google sign-in could not be completed. Use your existing sign-in method or contact support.");
}

export async function findOrCreateGoogleUser({ email, sub, name, emailVerified }, getUsers = () => col("users")) {
  if (typeof sub !== "string" || !sub.trim() || sub.length > 200) {
    throw new GoogleAccountError(400, "google_identity_invalid", "Google sign-in could not be completed.");
  }
  const users = await getUsers();
  const identity = { oauth_provider: "google", oauth_sub: sub };
  const linked = await users.findOne(identity);
  if (linked) {
    const { id, email, role = "individual", password_session_version = null } = linked;
    return { id, email, role, password_session_version };
  }

  const normalizedEmail = normalizeEmail(email);
  if ((emailVerified !== true && emailVerified !== "true") || !validEmail(normalizedEmail)) {
    throw new GoogleAccountError(403, "google_email_unverified", "Google must verify your email before you can create an account.");
  }
  if ((await findAccountsByEmail(users, normalizedEmail)).length) throw accountConflict();

  const now = new Date();
  const doc = {
    ...identity,
    id: crypto.randomUUID(),
    email: normalizedEmail,
    normalized_email: normalizedEmail,
    full_name: cleanStr(name, 200) || null,
    role: "individual",
    status: "active",
    created_at: now,
    updated_at: now,
  };
  try {
    await users.insertOne(doc);
  } catch (error) {
    if (isDuplicateEmail(error)) throw accountConflict();
    throw error;
  }
  return { id: doc.id, email: doc.email, role: doc.role };
}

export function createGoogleAuthRouter({
  exchangeCode = exchangeCodeForTokens,
  verifyToken = verifyGoogleIdToken,
  getUsers = () => col("users"),
  startSession = createSession,
  readToken = readSessionToken,
  revokeToken = revokeSession,
  setCookie = setSessionCookie,
  recordFailure = auditFailure,
  recordSuccess = auditSuccess,
} = {}) {
  const router = Router();

  // GET /api/v1/auth/google/start
  router.get("/start", oauthRateLimit, (req, res) => {
    const clientId = cleanStr(process.env.GOOGLE_OIDC_CLIENT_ID, 500);
    const clientSecret = cleanStr(process.env.GOOGLE_OIDC_CLIENT_SECRET, 500);

    if (!clientId || !clientSecret) {
      return sendError(res, {
        statusCode: 500,
        message: "Google sign-in is not configured",
        errors: [{ code: "google_oidc_not_configured", message: "Google sign-in is not configured" }],
      });
    }

    const returnUrl = loginReturnUrl(req.query.returnOrigin);
    if (!returnUrl) {
      return sendError(res, {
        statusCode: 400,
        message: "Google sign-in cannot return to this frontend.",
        errors: [{ code: "invalid_google_return_origin", message: "Google sign-in cannot return to this frontend." }],
      });
    }
    return res.redirect(buildAuthUrl(returnUrl));
  });

  // GET /api/v1/auth/google/callback
  router.get("/callback", oauthRateLimit, async (req, res) => {
    try {
      const { code, state } = req.query;

      if (!code || !state) {
        await recordFailure(req, "auth.google.callback", {
          target_type: "user",
          provider: "google",
          metadata: { reason: "missing_code_or_state" },
        });
        return res.status(400).send("Missing code/state");
      }

      let st;
      try {
        st = verifyJwt(String(state));
      } catch {
        await recordFailure(req, "auth.google.callback", {
          target_type: "user",
          provider: "google",
          metadata: { reason: "bad_state" },
        });
        return res.status(400).send("Bad state");
      }

      const returnUrl =
        typeof st?.r === "string" && st.r.trim()
          ? st.r
          : loginReturnUrl();

      const tok = await exchangeCode(String(code));
      const idToken = tok?.id_token;

      if (!idToken) {
        await recordFailure(req, "auth.google.callback", {
          target_type: "user",
          provider: "google",
          metadata: { reason: "missing_id_token" },
        });
        return res.status(502).send("No id_token from Google");
      }

      const info = await verifyToken(idToken);

      const email = info.email;
      const sub = cleanStr(info.sub, 200);
      const name = cleanStr(info.name, 200);

      const user = await findOrCreateGoogleUser({
        email,
        sub,
        name,
        emailVerified: info.email_verified,
      }, getUsers);

      const currentSession = readToken(req);
      if (currentSession) await revokeToken(currentSession);

      const rawSession = await startSession(user.id, user.password_session_version ?? null);
      setCookie(res, rawSession);

      await recordSuccess(req, "auth.google.callback", {
        actor_user_id: user.id,
        actor_role: user.role,
        target_type: "user",
        target_id: user.id,
        provider: "google",
        metadata: { email: user.email },
      });

      return res.redirect(returnUrl);
    } catch (error) {
      const rejected = error instanceof GoogleAccountError;
      const code = rejected ? error.code : "server_error";
      if (!rejected) console.error("[auth/google/callback] sign-in failed");
      await recordFailure(req, "auth.google.callback", {
        target_type: "user",
        provider: "google",
        metadata: { reason: code },
      });
      const message = rejected ? error.message : "Google sign-in failed. Please try again.";
      return sendError(res, { statusCode: rejected ? error.status : 500, message, errors: [{ code, message }] });
    }
  });

  return router;
}

export default createGoogleAuthRouter();
