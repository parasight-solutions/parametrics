import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router } from "express";

import { col } from "../lib/mongo.js";
import { authenticate as defaultAuthenticate, isActiveUser } from "../middleware/auth.js";
import { createRateLimiter, mutationRateLimit, uploadRateLimit } from "../middleware/rateLimit.js";
import { auditFailure, auditSuccess } from "../services/auditLog.js";
import { clearSessionCookie } from "../services/authSessions.js";
import { AVATAR_MAX_BYTES, createAvatarStorage } from "../services/avatarStorage.js";
import { createImageUploadMiddleware } from "../services/postImageStorage.js";
import {
  addressMatch, InvalidProfileGeography, publicUser, resolveProfileAddress, validateProfile,
} from "../services/userProfile.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import { newPasswordError } from "../services/accountCredentials.js";
import { canSetFirstPassword, passwordCredentialFilter } from "../services/passwordReset.js";

// The multipart parser reports a limit as soon as the limit is reached.
const uploadAvatar = createImageUploadMiddleware({ maxBytes: AVATAR_MAX_BYTES + 1, fieldName: "image", maxFields: 0 });
const passwordRateLimit = createRateLimiter({ action: "passwordChange", max: 8, windowSeconds: 60 });
const updatedDocument = { returnDocument: "after", includeResultMetadata: false };

function fail(res, statusCode, code, message, field) {
  return sendError(res, { statusCode, message, errors: [{ code, message, field }] });
}

const missingUser = (res) => fail(res, 401, "unauthorized", "Authentication required");

async function removeAvatar(storage, userId, key) {
  if (!key) return;
  try {
    await storage.remove(userId, key);
  } catch {
    console.error("[users] unable to remove an unreferenced profile photo");
  }
}

export function createUsersRouter({
  authenticate = defaultAuthenticate,
  getUsers = () => col("users"),
  getGeography = col,
  getStorage = createAvatarStorage,
  comparePassword = bcrypt.compare,
  hashPassword = bcrypt.hash,
  recordSuccess = auditSuccess,
  recordFailure = auditFailure,
} = {}) {
  const router = Router();
  router.use(authenticate);

  router.get("/", async (req, res) => {
    const users = await getUsers();
    const user = await users.findOne({ id: req.user.user_id });
    if (!user) return missingUser(res);
    const { options: addressOptions } = await resolveProfileAddress(user.address, undefined, getGeography);
    return sendSuccess(res, { data: { user: { ...publicUser(user), addressOptions } } });
  });

  router.patch("/", mutationRateLimit, async (req, res) => {
    let changes;
    try {
      changes = validateProfile(req.body);
    } catch (error) {
      const problems = error.problems ?? [{ message: error.message }];
      return sendError(res, {
        statusCode: 400,
        message: error.message,
        errors: problems.map((problem) => ({ ...problem, code: "invalid_profile" })),
      });
    }
    const users = await getUsers();
    const id = req.user.user_id;
    const { address, ...fields } = changes;
    const current = await users.findOne({ id });
    if (!current) return missingUser(res);
    const preservesLastName = !Object.hasOwn(fields, "last_name");
    const lastName = preservesLastName ? current.last_name : fields.last_name;
    fields.full_name = [fields.first_name, typeof lastName === "string" ? lastName.trim() : ""]
      .filter(Boolean).join(" ");
    let geography;
    try {
      geography = await resolveProfileAddress(current.address, address, getGeography);
    } catch (error) {
      if (error instanceof InvalidProfileGeography) return fail(res, 400, "invalid_profile", error.message, error.field);
      throw error;
    }
    const update = Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [key, { $literal: value }]),
    );
    if (address) {
      update.address = { $mergeObjects: [
        { $cond: [{ $eq: [{ $type: "$address" }, "object"] }, "$address", {}] },
        { $literal: geography.changes },
      ] };
    }
    const user = await users.findOneAndUpdate({
      id,
      ...addressMatch(current.address),
      ...(preservesLastName && { last_name: { $eq: current.last_name ?? null } }),
    }, [
      { $set: { ...update, updated_at: "$$NOW" } },
    ], updatedDocument);
    if (!user) {
      if (!await users.findOne({ id })) return missingUser(res);
      return fail(res, 409, "profile_changed", "The profile changed in another request. Reload and try again.");
    }
    await recordSuccess(req, "user.profile.update", { target_type: "user", target_id: id });
    return sendSuccess(res, { data: { user: { ...publicUser(user), addressOptions: geography.options } }, message: "Profile saved" });
  });

  router.get("/image", async (req, res) => {
    const users = await getUsers();
    const user = await users.findOne({ id: req.user.user_id });
    return user ? sendSuccess(res, { data: publicUser(user).image }) : missingUser(res);
  });

  router.patch("/image", uploadRateLimit, uploadAvatar, async (req, res) => {
    const id = req.user.user_id;
    const users = await getUsers();
    const user = await users.findOne({ id });
    if (!user) return missingUser(res);

    const storage = getStorage();
    let avatar;
    try {
      avatar = await storage.save(id, req.file?.buffer);
    } catch (error) {
      if (error.code === "invalid_image") return fail(res, 400, error.code, error.message);
      if (error.code === "image_too_large") return fail(res, 413, error.code, error.message);
      return fail(res, 500, "avatar_storage_error", "Unable to store the profile photo");
    }

    let result;
    try {
      result = await users.updateOne({ id, avatar_key: user.avatar_key ?? null }, {
        $set: { avatar_key: avatar.key, image: avatar.photo, updated_at: new Date() },
      });
    } catch (error) {
      // A transport/write-concern failure can leave a write in flight. Only unlink after a definite rejection.
      if ([66, 11000, 121].includes(error.code) && !error.writeConcernError) {
        await removeAvatar(storage, id, avatar.key);
      } else {
        console.error("[users] profile photo write outcome unknown; keeping the file");
      }
      return fail(res, 500, "avatar_save_failed", "Unable to confirm the profile photo was saved. Reload before retrying.");
    }
    if (!result.matchedCount) {
      await removeAvatar(storage, id, avatar.key);
      return fail(res, 409, "avatar_changed", "Profile photo changed. Reload before retrying.");
    }
    await removeAvatar(storage, id, user.avatar_key);
    await recordSuccess(req, "user.photo.update", { target_type: "user", target_id: id });
    return sendSuccess(res, { data: avatar.photo, message: "Profile photo saved" });
  });

  router.delete("/image", mutationRateLimit, async (req, res) => {
    const id = req.user.user_id;
    const users = await getUsers();
    const user = await users.findOne({ id });
    if (!user) return missingUser(res);
    if (!user.avatar_key) return sendSuccess(res, { data: null, message: "Profile photo removed" });

    const result = await users.updateOne({ id, avatar_key: user.avatar_key }, {
      $unset: { avatar_key: "", image: "" },
      $set: { updated_at: new Date() },
    });
    if (!result.matchedCount) return fail(res, 409, "avatar_changed", "Profile photo changed. Reload before retrying.");
    await removeAvatar(getStorage(), id, user.avatar_key);
    await recordSuccess(req, "user.photo.delete", { target_type: "user", target_id: id });
    return sendSuccess(res, { data: null, message: "Profile photo removed" });
  });

  router.patch("/password", passwordRateLimit, async (req, res) => {
    const id = req.user.user_id;
    const audit = { target_type: "user", target_id: id };
    const reject = async (status, code, message, field) => {
      await recordFailure(req, "user.password.change", { ...audit, metadata: { reason: code } });
      return fail(res, status, code, message, field);
    };
    const users = await getUsers();
    const user = await users.findOne({ id });
    if (!isActiveUser(user)) return missingUser(res);
    const { password: hasPassword, google } = publicUser(user).authMethods;
    if (!hasPassword && !canSetFirstPassword(user, google)) {
      return reject(409, "local_password_not_configured", "This account has no ParaMetrics password");
    }
    const session = req.authSession;
    if (session && (session.password_session_version ?? null) !== (user.password_session_version ?? null) &&
        (!session.token_hash || session.token_hash !== user.password_session_retained_hash)) {
      return reject(409, "password_changed", "Password changed in another request. Try again.");
    }
    const { currentPassword, newPassword } = req.body ?? {};
    if (hasPassword && (typeof currentPassword !== "string" || !currentPassword || Buffer.byteLength(currentPassword) > 1024)) {
      return reject(400, "invalid_current_password", "Enter your current password", "currentPassword");
    }
    const passwordError = newPasswordError(newPassword);
    if (passwordError) return reject(400, "invalid_new_password", passwordError, "newPassword");
    if (hasPassword && !(await comparePassword(currentPassword, user.password))) {
      return reject(400, "incorrect_current_password", "Current password is incorrect", "currentPassword");
    }
    if (hasPassword && await comparePassword(newPassword, user.password)) {
      return reject(400, "password_reused", "Choose a different password", "newPassword");
    }

    const password = await hashPassword(newPassword, 10);
    const retainedHash = req.authSession?.user_id === id ? req.authSession.token_hash : null;
    const result = await users.updateOne(passwordCredentialFilter(user), {
      $set: {
        password,
        password_session_version: randomUUID(),
        password_session_retained_hash: retainedHash ?? null,
        updated_at: new Date(),
      },
      $currentDate: { password_changed_at: true },
      $unset: { password_reset: "" },
    });
    if (!result.matchedCount) return reject(409, "password_changed", "Password changed in another request. Try again.");

    if (!retainedHash) clearSessionCookie(res);
    await recordSuccess(req, "user.password.change", audit);
    return sendSuccess(res, {
      data: { requiresLogin: !retainedHash },
      message: hasPassword
        ? "Password changed. Other sessions have been signed out."
        : "Password set. Other sessions have been signed out.",
    });
  });

  return router;
}

export default createUsersRouter();
