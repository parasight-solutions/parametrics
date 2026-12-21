// apps/api/src/middleware/auth.js
import { col } from "../lib/mongo.js";
import { readSessionToken, resolveSession } from "../services/authSessions.js";
import { sendError } from "../utils/apiResponse.js";

function sendUnauthorized(res) {
  return sendError(res, {
    statusCode: 401,
    message: "Authentication required",
    errors: [{ code: "unauthorized", message: "Authentication required" }],
  });
}

export function isActiveUser(user) {
  if (!user || user.deleted === true || user.disabled === true) return false;
  const status = String(user.status || "").trim().toLowerCase();
  return !["disabled", "deleted", "inactive"].includes(status);
}

export function createAuthenticate({
  readToken = readSessionToken,
  resolve = resolveSession,
  findUser = async (userId) => {
    const users = await col("users");
    return users.findOne(
      { id: String(userId) },
      { projection: {
        id: 1, role: 1, status: 1, disabled: 1, deleted: 1,
        password_session_version: 1, password_session_retained_hash: 1,
      } },
    );
  },
} = {}) {
  return async function authenticate(req, res, next) {
    const token = readToken(req);
    if (!token) return sendUnauthorized(res);

    try {
      const session = await resolve(token);
      if (!session?.user_id) return sendUnauthorized(res);

      const user = await findUser(session.user_id);
      if (!isActiveUser(user)) return sendUnauthorized(res);
      // A password change invalidates sessions even if an old login finishes after the change.
      if ((session.password_session_version ?? null) !== (user.password_session_version ?? null) &&
          (!session.token_hash || session.token_hash !== user.password_session_retained_hash)) {
        return sendUnauthorized(res);
      }

      req.authSession = session;
      req.user = {
        user_id: String(user.id),
        role: user.role || "individual",
      };
      return next();
    } catch (error) {
      console.error("[auth] session lookup failed", error);
      return sendError(res, {
        statusCode: 500,
        message: "Unable to authenticate request",
        errors: [{ code: "server_error", message: "Unable to authenticate request" }],
      });
    }
  };
}

export const authenticate = createAuthenticate();
