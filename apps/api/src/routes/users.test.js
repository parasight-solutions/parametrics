import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import bcrypt from "bcryptjs";
import sharp from "sharp";

import { createApp } from "../app.js";
import { connection } from "../lib/queues.js";
import { createAuthenticate } from "../middleware/auth.js";
import { AVATAR_MAX_BYTES, createAvatarStorage } from "../services/avatarStorage.js";
import { publicUser } from "../services/userProfile.js";
import { createUsersRouter } from "./users.js";

after(() => connection.disconnect());

async function fixture(t, overrides = {}, seed = {}) {
  const user = { id: "user-a", email: "a@example.com", role: "user", ...seed };
  const users = {
    findOne: async (filter) => {
      assert.deepEqual(filter, { id: user.id });
      return { ...user };
    },
    updateOne: async (filter, update) => {
      assert.equal(filter.id, user.id);
      for (const key of ["avatar_key", "password"]) {
        if (Object.hasOwn(filter, key) && filter[key] !== (user[key] ?? null)) return { matchedCount: 0 };
      }
      Object.assign(user, update.$set);
      for (const key of Object.keys(update.$unset ?? {})) delete user[key];
      return { matchedCount: 1 };
    },
    findOneAndUpdate: async (filter, [update]) => {
      assert.deepEqual(filter, { id: user.id });
      const { address, updated_at, ...fields } = update.$set;
      for (const [key, value] of Object.entries(fields)) user[key] = value.$literal;
      if (address) user.address = { ...user.address, ...address.$mergeObjects[1].$literal };
      return user;
    },
  };
  const authenticate = createAuthenticate({
    resolve: async (token) => ({ user_id: user.id, token_hash: token }),
    findUser: async () => user,
  });
  const router = createUsersRouter({
    getUsers: async () => users,
    authenticate,
    recordSuccess: async () => {},
    recordFailure: async () => {},
    ...overrides,
  });
  const server = createApp({
    configureApiRoutes: (app) => app.use("/api/v1/account-fixture", router),
  }).listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (method, route = "", body, token = "session-a") => {
    const headers = token ? { cookie: `pm_session=${token}` } : {};
    if (body && !(body instanceof FormData)) headers["Content-Type"] = "application/json";
    const response = await fetch(`${base}/api/v1/account-fixture${route}`, {
      method, headers, body: headers["Content-Type"] ? JSON.stringify(body) : body,
    });
    return { status: response.status, body: await response.json() };
  };
  return { user, users, request, base };
}

test("mounted routes require authentication, and profile reads and edits only the session user", async (t) => {
  const { request, user, base } = await fixture(t, {}, {
    full_name: "Ada Lovelace", oauth_provider: "google", oauth_sub: "private-subject",
    address: { line2: "Existing value" },
  });
  for (const [method, route] of [
    ["GET", ""], ["PATCH", ""], ["GET", "/image"], ["PATCH", "/image"],
    ["DELETE", "/image"], ["PATCH", "/password"],
  ]) {
    assert.equal((await fetch(`${base}/api/v1/users${route}`, { method })).status, 401);
  }
  const profile = (await request("GET")).body.data.user;
  assert.equal(profile.full_name, "Ada Lovelace");
  assert.equal(profile.first_name, null);
  assert.deepEqual(profile.authMethods, { password: false, google: true });
  assert.doesNotMatch(JSON.stringify(profile), /private-subject|oauth_sub/);

  for (const extra of [{ role: "admin" }, { id: "user-b" }, { email: "b@example.com" }, { address: { secret: "hidden" } }]) {
    assert.equal((await request("PATCH", "", { first_name: "Ada", last_name: "Lovelace", ...extra })).status, 400);
  }
  assert.equal((await request("PATCH", "", { first_name: " ", last_name: "Lovelace" })).status, 400);
  const saved = await request("PATCH", "", {
    first_name: " Ada ", last_name: "Byron", mobile_no: "+44 123-45", address: { city: "London", line2: "" },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.data.user.full_name, "Ada Byron");
  assert.equal(saved.body.data.user.address.line2, null);
  assert.equal(user.email, "a@example.com");
  assert.equal(user.oauth_sub, "private-subject");
  assert.deepEqual(publicUser({ ...user, password: "secret-hash" }).authMethods, { password: true, google: true });
});

test("photo upload validates content and limit, replaces safely, and removes only an owned file", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "parametrics-avatar-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const storage = createAvatarStorage({ root, publicBase: "https://api.example.com/avatars" });
  const previousRoot = process.env.USER_AVATAR_DIR;
  process.env.USER_AVATAR_DIR = root;
  t.after(() => {
    if (previousRoot === undefined) delete process.env.USER_AVATAR_DIR;
    else process.env.USER_AVATAR_DIR = previousRoot;
  });
  const { request, user, users, base } = await fixture(t, { getStorage: () => storage });
  const png = await sharp({ create: { width: 800, height: 400, channels: 3, background: "#7851a9" } }).png().toBuffer();
  const photo = (contents = png) => {
    const data = new FormData();
    data.append("image", new Blob([contents], { type: "image/png" }), "avatar.png");
    return data;
  };
  assert.equal((await request("PATCH", "/image", photo("invalid bytes"))).status, 400);
  assert.equal((await request("PATCH", "/image", photo(new Uint8Array(AVATAR_MAX_BYTES + 1)))).status, 413);
  const first = await request("PATCH", "/image", photo());
  assert.equal(first.status, 200);
  const firstKey = user.avatar_key;
  const resized = await sharp(await readFile(storage.filePath(firstKey))).metadata();
  assert.deepEqual([resized.format, resized.width, resized.height], ["webp", 512, 256]);
  assert.equal((await request("GET", "/image")).body.data.url, first.body.data.url);
  const publicPhoto = await fetch(`${base}/avatars/${firstKey}`);
  assert.equal(publicPhoto.status, 200);
  assert.equal(publicPhoto.headers.get("content-type"), "image/webp");
  assert.equal(publicPhoto.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.equal(publicPhoto.headers.get("cache-control"), "no-store");
  await publicPhoto.arrayBuffer();

  const save = storage.save;
  storage.save = async () => { throw Object.assign(new Error("private storage path"), { code: "ENOSPC" }); };
  const storageError = await request("PATCH", "/image", photo());
  assert.equal(storageError.status, 500);
  assert.equal(storageError.body.errors[0].code, "avatar_storage_error");
  assert.doesNotMatch(JSON.stringify(storageError.body), /private storage path/);
  storage.save = save;

  const updateOne = users.updateOne;
  users.updateOne = async () => { throw Object.assign(new Error("write rejected"), { code: 121 }); };
  assert.equal((await request("PATCH", "/image", photo())).status, 500);
  assert.deepEqual(await readdir(root), [firstKey]);
  users.updateOne = updateOne;

  const concurrent = await Promise.all([request("PATCH", "/image", photo()), request("PATCH", "/image", photo())]);
  assert.deepEqual(concurrent.map(({ status }) => status).sort(), [200, 409]);
  assert.deepEqual(await readdir(root), [user.avatar_key]);

  const unrelated = await storage.save("user-b", png);
  await storage.remove(user.id, unrelated.key);
  assert.equal((await request("DELETE", "/image")).status, 200);
  assert.equal((await request("GET", "/image")).body.data, null);
  assert.deepEqual(await readdir(root), [unrelated.key]);
  assert.equal(storage.filePath("../anything.webp"), null);
});

test("password change verifies a local hash and atomically invalidates other sessions", async (t) => {
  const current = "Old1234!";
  const first = "New1234!";
  const second = "New5678!";
  const password = await bcrypt.hash(current, 4);
  const { request, user } = await fixture(t, {}, { password });
  const change = (currentPassword, newPassword) => request("PATCH", "/password", { currentPassword, newPassword });
  assert.equal((await change("wrong password", first)).body.errors[0].code, "incorrect_current_password");
  assert.equal((await change(current, current)).body.errors[0].code, "password_reused");
  const attempts = await Promise.all([
    change(current, first),
    change(current, second),
  ]);
  assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 409]);
  const winner = attempts.find(({ status }) => status === 200);
  assert.deepEqual(winner.body.data, { requiresLogin: false });
  assert.ok(await bcrypt.compare(attempts[0] === winner ? first : second, user.password));
  assert.doesNotMatch(JSON.stringify(winner.body), /Old1234!|New1234!|New5678!|token_hash|session-a/);
  assert.equal((await request("GET")).status, 200);
  assert.equal((await request("GET", "", undefined, "old-other-session")).status, 401);
  assert.ok(user.password_session_version);
});

test("new password follows the form pattern and retains the bcrypt byte limit", async (t) => {
  const currentPassword = "old passphrase";
  const password = await bcrypt.hash(currentPassword, 4);
  const { request } = await fixture(t, {}, { id: "password-policy-user", password });
  const change = (newPassword) => request("PATCH", "/password", { currentPassword, newPassword });
  for (const invalid of ["Abc12!x", "Abcdef12", "Abcdefg!", "1234567!"]) {
    const result = await change(invalid);
    assert.equal(result.status, 400);
    assert.equal(result.body.errors[0].code, "invalid_new_password");
  }
  const tooLong = await change("Aa1!" + "é".repeat(35));
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.body.message, /72 UTF-8 bytes/);
  assert.equal((await change("New1234!")).status, 200);
});

test("Google-only account cannot acquire a password through the password-change route", async (t) => {
  const { request, user } = await fixture(t, {}, { oauth_provider: "google", oauth_sub: "private" });
  const result = await request("PATCH", "/password", { currentPassword: "anything", newPassword: "new passphrase" }, "google-session");
  assert.equal(result.status, 409);
  assert.equal(result.body.errors[0].code, "local_password_not_configured");
  assert.equal(user.password, undefined);
});
