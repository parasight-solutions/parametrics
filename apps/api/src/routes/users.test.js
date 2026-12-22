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

const geographyRows = {
  geo_countries: [{ id: 101, name: "India" }, { id: 202, name: "Japan" }],
  geo_states: [
    { id: 4008, name: "Maharashtra", country_id: 101 },
    { id: 5008, name: "Tokyo", country_id: 202 },
    { id: 4009, name: "Central", country_id: 101 },
    { id: 4010, name: "Central", country_id: 101 },
  ],
  geo_cities: [
    { id: 133024, name: "Mumbai", country_id: 101, state_id: 4008 },
    { id: 133025, name: "Wrong country", country_id: 202, state_id: 4008 },
    { id: 133026, name: "Tokyo", country_id: 202, state_id: 5008 },
  ],
};

async function getGeography(table) {
  const find = (filter) => geographyRows[table].filter((row) => Object.entries(filter).every(([key, value]) =>
    value?.$regex ? new RegExp(value.$regex, value.$options).test(row[key]) : row[key] === value));
  return {
    findOne: async (filter) => find(filter)[0] ?? null,
    find: (filter) => ({ limit: (max) => ({ toArray: async () => find(filter).slice(0, max) }) }),
  };
}

async function fixture(t, overrides = {}, seed = {}) {
  const user = { id: "user-a", email: "a@example.com", role: "user", ...seed };
  const users = {
    findOne: async (filter) => {
      assert.deepEqual(filter, { id: user.id });
      return { ...user };
    },
    updateOne: async (filter, update) => {
      assert.equal(filter.id, user.id);
      for (const [key, condition] of Object.entries(filter)) {
        const value = user[key] ?? null;
        if (condition && Object.hasOwn(condition, "$ne")) {
          if (condition.$ne === value) return { matchedCount: 0 };
        } else {
          const expected = condition && Object.hasOwn(condition, "$eq") ? condition.$eq : condition;
          if (expected !== value) return { matchedCount: 0 };
        }
      }
      Object.assign(user, update.$set);
      for (const key of Object.keys(update.$currentDate ?? {})) user[key] = new Date();
      for (const key of Object.keys(update.$unset ?? {})) delete user[key];
      return { matchedCount: 1 };
    },
    findOneAndUpdate: async (filter, [update]) => {
      assert.equal(filter.id, user.id);
      if (filter.last_name && (user.last_name ?? null) !== filter.last_name.$eq) return null;
      for (const [field, condition] of Object.entries(filter)) {
        if (field.startsWith("address.") && (user.address?.[field.slice(8)] ?? null) !== condition.$eq) return null;
      }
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
    getGeography,
    authenticate,
    recordSuccess: async () => {},
    recordFailure: async () => {},
    ...overrides,
  });
  const server = createApp({
    configureApiRoutes: (app) => app.use("/account-fixture", router),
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
    const response = await fetch(`${base}/account-fixture${route}`, {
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

const profileDetails = { first_name: "Ada", last_name: "Lovelace" };
test("profile PATCH preserves an omitted last name and explicitly clears a blank one", async (t) => {
  const { request, user } = await fixture(t, {}, { first_name: "Ada", last_name: "Lovelace", full_name: "Ada Lovelace" });
  const rename = await request("PATCH", "", { first_name: " Augusta " });
  assert.equal(rename.status, 200);
  assert.equal(user.last_name, "Lovelace");
  assert.equal(user.full_name, "Augusta Lovelace");
  const clear = await request("PATCH", "", { first_name: "Augusta", last_name: "  " });
  assert.equal(clear.status, 200);
  assert.equal(user.last_name, null);
  assert.equal(user.full_name, "Augusta");
  const blank = await request("PATCH", "", { first_name: "  ", last_name: "" });
  assert.equal(blank.status, 400);
});
const india = { country_id: 101, country: "India", state_id: 4008, state: "Maharashtra", city_id: 133024, city: "Mumbai" };

test("stored geography resolves directly by ID and PATCH persists canonical names and numeric references", async (t) => {
  const { request, user } = await fixture(t, {}, { address: { ...india, country: "Old label", line1: "Saved street" } });
  const expected = {
    country: { value: 101, label: "India" },
    state: { value: 4008, label: "Maharashtra" },
    city: { value: 133024, label: "Mumbai" },
  };
  const profile = (await request("GET")).body.data.user;
  assert.deepEqual(profile.addressOptions, expected);
  assert.equal(user.address.country, "Old label");
  const saved = await request("PATCH", "", { ...profileDetails, address: { ...india, country: "Client label" } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.data.user.addressOptions, expected);
  assert.deepEqual(user.address, { ...india, line1: "Saved street" });
  const partial = await request("PATCH", "", { ...profileDetails, address: { postal_code: "400001" } });
  assert.equal(partial.status, 200);
  assert.deepEqual(user.address, { ...india, line1: "Saved street", postal_code: "400001" });
  assert.equal((await request("PATCH", "", { ...profileDetails, address: { country_id: 101, country: "Japan" } })).status, 200);
  assert.equal(user.address.city_id, 133024);
  assert.equal((await request("PATCH", "", { ...profileDetails, address: null })).status, 200);
  assert.ok(Object.values(user.address).every((value) => value === null));
});

test("invalid reference types and cross-parent IDs fail before any profile write", async (t) => {
  const { request, user, users } = await fixture(t, {}, { address: { ...india } });
  users.findOneAndUpdate = async () => assert.fail("Invalid geography attempted a write");
  for (const address of [
    { country_id: "101" }, { country_id: 0 }, { country_id: true },
    { country_id: 1.1 }, { country_id: Number.MAX_SAFE_INTEGER + 1 }, { country_id: 999 },
    { state_id: 5008 }, { city_id: 133025 }, { city_id: 133026 },
    { country_id: null, state_id: 4008 }, { state_id: null, city_id: 133024 },
  ]) {
    const result = await request("PATCH", "", { ...profileDetails, address });
    assert.equal(result.status, 400, JSON.stringify(address));
    assert.equal(result.body.errors[0].code, "invalid_profile");
    const offending = Object.keys(address).find((field) => address[field] !== null);
    assert.equal(result.body.errors[0].field, `address.${offending}`);
    assert.deepEqual(user.address, india);
  }
  assert.equal((await request("PATCH", "", { ...profileDetails, addressOptions: {} })).status, 400);
  const invalid = await request("PATCH", "", { first_name: "", mobile_no: "bad", address: { postal_code: 123 } });
  assert.deepEqual(invalid.body.errors.map(({ field }) => field), ["first_name", "mobile_no", "address.postal_code"]);
});

test("changing a parent clears omitted descendants and explicit valid replacements are preserved", async (t) => {
  const { request, user } = await fixture(t, {}, { address: { ...india } });
  const save = (address) => request("PATCH", "", { ...profileDetails, address });
  assert.equal((await save({ country_id: 202, state_id: 5008, city_id: 133026 })).status, 200);
  assert.equal(user.address.city, "Tokyo");
  assert.equal((await save({ country_id: 101 })).status, 200);
  assert.deepEqual(user.address, { ...india, state_id: null, state: null, city_id: null, city: null });
  assert.equal((await save({ state_id: 4008, city_id: 133024 })).status, 200);
  assert.equal((await save({ state_id: null })).status, 200);
  assert.equal(user.address.city_id, null);
  assert.equal((await save({ country_id: null })).status, 200);
  assert.ok(Object.values(user.address).every((value) => value === null));
});

test("legacy names link uniquely on save, preserve ambiguous text and never replace a stale stored ID on read", async (t) => {
  const { request, user } = await fixture(t, {}, {
    address: { country: "india", state: "Central", city: "Historical name", line2: "Saved" },
  });
  const get = async () => (await request("GET")).body.data.user;
  const save = (address) => request("PATCH", "", { ...profileDetails, address });
  assert.deepEqual((await get()).addressOptions, { country: { value: 101, label: "India" }, state: null, city: null });
  assert.equal(user.address.country_id, undefined);
  assert.equal((await save({ country: "india", state: "Central", city: "Historical name" })).status, 200);
  assert.deepEqual(user.address, { country_id: 101, country: "India", state_id: null, state: "Central", city_id: null, city: "Historical name", line2: "Saved" });
  assert.equal((await save({ state: "maharashtra", city: "mumbai" })).status, 200);
  assert.equal(user.address.city_id, 133024);
  assert.equal((await save({ state: "Old unlisted state" })).status, 200);
  assert.equal(user.address.state, "Old unlisted state");
  assert.equal(user.address.state_id, null);
  assert.equal(user.address.city, null);
  user.address.country_id = 999;
  const stale = await get();
  assert.equal(stale.address.country, "India");
  assert.equal(stale.addressOptions.country, null);
  assert.equal((await save({ line1: "Updated street" })).status, 200);
  assert.equal(user.address.country_id, 999);
});

test("a concurrent geography change rejects a PATCH without overwriting the intervening write", async (t) => {
  const { request, user, users } = await fixture(t, {}, { address: { ...india, line1: "Saved street" } });
  const update = users.findOneAndUpdate;
  users.findOneAndUpdate = async (...args) => {
    user.address.state_id = null;
    user.address.state = null;
    return update(...args);
  };
  const result = await request("PATCH", "", { ...profileDetails, address: { city_id: null, line1: "Client street" } });
  assert.equal(result.status, 409);
  assert.equal(result.body.errors[0].code, "profile_changed");
  assert.equal(user.address.line1, "Saved street");
  assert.equal(user.address.state_id, null);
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
  const { request, user } = await fixture(t, {}, { password, password_reset: { token_hash: "fixture" } });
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
  assert.equal(user.password_reset, undefined);
  assert.ok(user.password_changed_at instanceof Date);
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

test("a Google-linked account can set its first password while retaining only its current session", async (t) => {
  for (const credentials of [{}, { password: null }, { password: "" }]) {
    const { request, user } = await fixture(t, {}, {
      id: `first-password-${String(credentials.password)}`,
      oauth_provider: "google", oauth_sub: "private", password_reset: { token_hash: "fixture" }, ...credentials,
    });
    const result = await request("PATCH", "/password", { newPassword: "New1234!" }, "google-session");
    assert.equal(result.status, 200);
    assert.match(result.body.message, /^Password set\./);
    assert.deepEqual(result.body.data, { requiresLogin: false });
    assert.ok(await bcrypt.compare("New1234!", user.password));
    assert.equal(user.oauth_sub, "private");
    assert.equal(user.password_reset, undefined);
    assert.ok(user.password_changed_at instanceof Date);
    assert.equal((await request("GET", "", undefined, "google-session")).status, 200);
    assert.equal((await request("GET", "", undefined, "old-session")).status, 401);
    const repeat = await request("PATCH", "/password", { newPassword: "New5678!" }, "google-session");
    assert.equal(repeat.body.errors[0].code, "invalid_current_password");
  }
});

test("concurrent first-password requests cannot overwrite the winning credential", async (t) => {
  const ready = Promise.withResolvers();
  let hashes = 0;
  const { request, user } = await fixture(t, {
    hashPassword: async (password) => {
      if (++hashes === 2) ready.resolve();
      await ready.promise;
      return `hash:${password}`;
    },
  }, { id: "concurrent-first-password", oauth_provider: "google", oauth_sub: "private" });
  const attempts = await Promise.all(["New1234!", "New5678!"].map((newPassword) =>
    request("PATCH", "/password", { newPassword })));
  assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(attempts.find(({ status }) => status === 409).body.errors[0].code, "password_changed");
  assert.equal(user.password, attempts[0].status === 200 ? "hash:New1234!" : "hash:New5678!");
});

test("an account without a provider subject cannot set a first password", async (t) => {
  const { request, user } = await fixture(t, {}, { id: "unlinked-google", oauth_provider: "google" });
  const result = await request("PATCH", "/password", { newPassword: "New1234!" });
  assert.equal(result.status, 409);
  assert.equal(result.body.errors[0].code, "local_password_not_configured");
  assert.equal(user.password, undefined);
});
