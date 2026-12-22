import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";

import { createAuthRouter } from "./auth.js";
import googleAuthRouter, { createGoogleAuthRouter, findOrCreateGoogleUser } from "./auth.google.js";
import { signJwt, verifyJwt } from "../lib/jwt.js";
import { RESET_PASSWORD_REUSED } from "../services/passwordReset.js";

test("Google sign-in returns to /signin on the allowed origin or the configured app URL", (t) => {
  const config = {
    NODE_ENV: "test",
    APP_URL: "http://localhost:3000/",
    GOOGLE_OIDC_CLIENT_ID: "test-client",
    GOOGLE_OIDC_CLIENT_SECRET: "test-secret",
    GOOGLE_OIDC_REDIRECT_URI: "http://localhost:5050/api/v1/auth/google/callback",
    CORS_ORIGINS: "http://localhost:5000",
  };
  const original = Object.fromEntries(Object.keys(config).map((name) => [name, process.env[name]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const start = routeHandler(googleAuthRouter, "/start", "get");
  for (const [query, expected] of [
    [{ returnOrigin: "http://localhost:5000" }, "http://localhost:5000/signin"],
    [{}, "http://localhost:3000/signin"],
  ]) {
    const res = { redirect(url) { this.url = url; } };
    start({ query }, res);
    const authorization = new URL(res.url);
    assert.equal(authorization.searchParams.get("redirect_uri"), config.GOOGLE_OIDC_REDIRECT_URI);
    assert.equal(verifyJwt(authorization.searchParams.get("state")).r, expected);
  }

  for (const returnOrigin of ["https://outside.example", "http://localhost:5000/dashboard", ["http://localhost:5000"]]) {
    const res = response();
    start({ query: { returnOrigin } }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.errors[0].code, "invalid_google_return_origin");
  }
});

test("Google login keeps profile names and the current password session version", async () => {
  const user = {
    _id: "db-user", id: "user-1", email: "user@example.com",
    oauth_provider: "google", oauth_sub: "google-subject",
    first_name: "Ada", last_name: "Byron", full_name: "Ada Byron",
    password_session_version: "session-version",
  };
  const users = {
    findOne: async (filter) => {
      assert.deepEqual(filter, { oauth_provider: "google", oauth_sub: "google-subject" });
      return { ...user };
    },
  };
  const result = await findOrCreateGoogleUser({
    email: user.email, sub: "google-subject", name: "Ada Lovelace",
  }, async () => users);
  assert.deepEqual([user.first_name, user.last_name, user.full_name], ["Ada", "Byron", "Ada Byron"]);
  assert.equal(result.password_session_version, "session-version");
});

function routeHandler(router, path, method) {
  const layer = router.stack.find(
    (item) => item.route?.path === path && item.route?.methods?.[method],
  );
  return layer.route.stack.at(-1).handle;
}

function response() {
  return {
    statusCode: 200,
    body: undefined,
    cookies: [],
    cleared: [],
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    cookie(...args) {
      this.cookies.push(args);
      return this;
    },
    clearCookie(...args) {
      this.cleared.push(args);
      return this;
    },
    send() {
      return this;
    },
  };
}

function createUsers(user) {
  return {
    async findOne() {
      return user;
    },
    find() { return { limit: () => ({ toArray: async () => [] }) }; },
  };
}

test("forgot password enqueues the same public request for all addresses without looking up users", async () => {
  const jobs = [];
  const router = createAuthRouter({
    getUsers: async () => assert.fail("Public forgot request must not query users"),
    auditSuccess: async () => {}, auditFailure: async () => {},
    loadResetQueue: async () => ({
      checkPasswordResetLimit: async (action, ip, email) => {
        assert.equal(action, "forgot");
        assert.equal(ip, "127.0.0.1");
        return email === "limited@example.com" ? 60 : 0;
      },
      enqueuePasswordReset: async (job) => {
        if (job.email.endsWith("@unavailable.test")) throw new Error("fixture queue unreachable");
        jobs.push(job);
      },
    }),
  });
  const handler = routeHandler(router, "/forgot-password", "post");
  const send = async (body) => {
    const res = response();
    await handler({ body, ip: "127.0.0.1", headers: { "x-forwarded-for": "198.51.100.3" } }, res);
    return res;
  };
  let generic;
  for (const email of [" Eligible@Example.com ", "unknown@example.com", "google@example.com", "disabled@example.com", "ambiguous@example.com"]) {
    const res = await send({ email });
    generic ??= res.body;
    assert.deepEqual(res.body, generic);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.cookies, []);
    assert.equal(res.body.data, null);
  }
  assert.deepEqual(Object.keys(jobs[0]).sort(), ["email", "requestId", "requestedAt"]);
  assert.equal(jobs[0].email, "eligible@example.com");
  assert.equal(jobs.length, 5);
  assert.equal((await send({ email: "bad", extra: true })).body.errors[0].code, "invalid_password_reset_request");
  assert.equal((await send({ email: "bad", extra: true })).body.errors[0].field, undefined);
  assert.equal((await send({ email: "bad" })).body.errors[0].field, "email");
  assert.equal((await send({ email: "limited@example.com" })).statusCode, 429);
  const unavailable = await send({ email: "first@unavailable.test" });
  assert.equal(unavailable.statusCode, 503);
  assert.deepEqual((await send({ email: "second@unavailable.test" })).body, unavailable.body);
});

test("reset accepts a strict payload, clears the cookie only on success, and does not create a session", async () => {
  const token = Buffer.alloc(32).toString("base64url");
  let redemption;
  let failLimiter = false;
  const router = createAuthRouter({
    getUsers: async () => ({}),
    createSession: async () => assert.fail("Reset must not create a session"),
    auditSuccess: async () => { throw new Error("fixture audit failure"); },
    auditFailure: async () => {},
    loadResetQueue: async () => ({
      checkPasswordResetLimit: async (action) => {
        assert.equal(action, "reset");
        if (failLimiter) throw new Error("fixture limiter unavailable");
        return 0;
      },
    }),
    consumeReset: async (body) => {
      assert.deepEqual(body, { token, newPassword: "Valid1! password" });
      return redemption;
    },
  });
  const handler = routeHandler(router, "/reset-password", "post");
  const send = async (body) => {
    const res = response();
    await handler({ body, headers: {} }, res);
    return res;
  };
  for (const body of [null, { token }, { token: token.slice(1), newPassword: "Valid1! password" },
    { token, newPassword: "weak" }, { token, newPassword: `Aa1!${"é".repeat(35)}` },
    { token, newPassword: "Valid1! password", confirmPassword: "Valid1! password" }]) {
    const res = await send(body);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.errors[0].code, "invalid_password_reset_request");
  }
  const body = { token, newPassword: "Valid1! password" };
  assert.equal((await send({ ...body, newPassword: "short" })).body.errors[0].field, "newPassword");
  assert.equal((await send({ ...body, token: "invalid" })).body.errors[0].field, undefined);
  const invalid = await send(body);
  assert.equal(invalid.body.errors[0].code, "invalid_or_expired_reset_token");
  assert.deepEqual(invalid.cleared, []);
  redemption = RESET_PASSWORD_REUSED;
  const reused = await send(body);
  assert.equal(reused.statusCode, 400);
  assert.deepEqual(reused.body.errors[0], { code: "password_reused", message: "Choose a different password.", field: "newPassword" });
  assert.deepEqual(reused.cleared, []);
  redemption = { id: "fixture" };
  const successful = await send(body);
  assert.equal(successful.statusCode, 200);
  assert.equal(successful.body.data, null);
  assert.equal(successful.cleared.length, 1);
  assert.deepEqual(successful.cookies, []);
  failLimiter = true;
  assert.equal((await send(body)).statusCode, 503);
});

test("login creates a cookie session and returns only the user", async () => {
  const user = {
    id: "user-1",
    email: "user@example.com",
    normalized_email: "user@example.com",
    password: "hash",
    role: "admin",
  };
  const router = createAuthRouter({
    getUsers: async () => createUsers(user),
    comparePassword: async () => true,
    createSession: async () => "raw-session",
    readSessionToken: () => "",
    revokeSession: async () => false,
    setSessionCookie: (res, token) => res.cookie("pm_session", token),
    auditSuccess: async () => {},
    auditFailure: async () => {},
    authenticate: (_req, _res, next) => next(),
  });
  const res = response();

  await routeHandler(router, "/login", "post")(
    { body: { email: user.email, password: "secret" }, headers: {} },
    res,
  );

  assert.deepEqual(res.cookies[0], ["pm_session", "raw-session"]);
  assert.deepEqual(res.body, {
    statusCode: 200,
    data: { user: {
      id: "user-1", email: "user@example.com", role: "admin",
      first_name: null, last_name: null, full_name: null, mobile_no: null,
      address: { line1: null, line2: null, city: null, state: null, postal_code: null, country: null, country_id: null, state_id: null, city_id: null },
      image: null, authMethods: { google: false, password: true },
    } },
    message: "Login successful",
    success: true,
  });
  assert.equal("token" in res.body.data, false);
});

function accountStore(records = []) {
  const matches = (filter) => records.filter((record) =>
    Object.entries(filter).every(([key, value]) =>
      value instanceof RegExp ? value.test(record[key]) : record[key] === value));
  return {
    records,
    async findOne(filter) { return matches(filter)[0] ?? null; },
    find(filter) { return { limit: (max) => ({ toArray: async () => matches(filter).slice(0, max) }) }; },
    async insertOne(user) {
      if (records.some((record) => record.normalized_email === user.normalized_email)) {
        throw Object.assign(new Error("Duplicate"), { code: 11000, keyPattern: { normalized_email: 1 } });
      }
      records.push(user);
    },
  };
}

const registration = { first_name: " Ada ", email: " A+B@Example.com ", password: "Demo123! " };
const bodyRequest = (body) => ({ body, headers: {} });

test("registration stores canonical values with bcrypt and a later login creates the first session", async () => {
  const users = accountStore();
  let sessions = 0;
  const router = createAuthRouter({
    getUsers: async () => users,
    createSession: async () => { sessions++; return "mock-cookie"; },
    auditSuccess: async (_req, action) => {
      if (action === "auth.register") throw new Error("audit unavailable");
    },
    auditFailure: async () => {},
  });
  const register = routeHandler(router, "/register", "post");
  const result = response();
  await register(bodyRequest(registration), result);
  assert.deepEqual(result.body, {
    statusCode: 201, data: null, message: "Registration successful. Please sign in.", success: true,
  });
  assert.deepEqual(result.cookies, []);
  assert.equal(sessions, 0);
  const [user] = users.records;
  assert.deepEqual([user.first_name, user.last_name, user.full_name], ["Ada", null, "Ada"]);
  assert.deepEqual([user.email, user.normalized_email, user.role, user.status], ["a+b@example.com", "a+b@example.com", "individual", "active"]);
  assert.ok(user.created_at instanceof Date && user.updated_at instanceof Date);
  assert.equal(await bcrypt.compare(registration.password, user.password), true);
  assert.equal(await bcrypt.compare(registration.password.trim(), user.password), false);
  assert.equal(user.oauth_sub, undefined);
  const login = response();
  await routeHandler(router, "/login", "post")(bodyRequest({ email: user.email, password: registration.password }), login);
  assert.equal(sessions, 1);
  assert.equal(login.body.data.user.id, user.id);
  assert.equal(login.body.data.user.password, undefined);
  assert.equal(login.cookies.length, 1);

  const named = response();
  await register(bodyRequest({ ...registration, email: "ada@example.com", last_name: " Byron " }), named);
  assert.equal(named.statusCode, 201);
  assert.equal(users.records[1].full_name, "Ada Byron");
});

test("registration rejects invalid fields and oversized UTF-8 passwords before hashing", async () => {
  const register = routeHandler(createAuthRouter({
    getUsers: async () => assert.fail("Invalid request reached the database"),
    hashPassword: async () => assert.fail("Invalid request reached hashing"),
    auditFailure: async () => {},
  }), "/register", "post");
  for (const body of [
    null, [], "invalid", { ...registration, role: "admin" }, { ...registration, oauth_sub: "external" },
    { ...registration, first_name: "  " }, { ...registration, first_name: "a".repeat(101) },
    { ...registration, last_name: 123 }, { ...registration, email: "invalid" },
    { ...registration, email: `${"x".repeat(245)}@example.com` }, { ...registration, password: "short" },
    { ...registration, password: `Aa1!${"é".repeat(35)}` },
  ]) {
    const result = response();
    await register(bodyRequest(body), result);
    assert.equal(result.statusCode, 400);
    assert.equal(result.body.errors[0].code, "invalid_registration");
  }
  const invalid = response();
  await register(bodyRequest({ first_name: "", last_name: 123, email: "invalid", password: "short" }), invalid);
  assert.deepEqual(invalid.body.errors.map(({ field }) => field), ["first_name", "last_name", "email", "password"]);
  const unknown = response();
  await register(bodyRequest({ ...registration, unknown: true }), unknown);
  assert.equal(unknown.body.errors[0].field, undefined);
});

test("registration covers normalized and legacy emails, concurrent insert races and unrelated duplicate keys", async () => {
  const users = accountStore([
    { email: "A+B@EXAMPLE.COM", oauth_provider: "google", oauth_sub: "existing" },
    { email: "other@example.com", normalized_email: "normalized@example.com" },
  ]);
  let hashed = 0;
  const router = createAuthRouter({
    getUsers: async () => users,
    hashPassword: async () => { hashed++; return "hash"; },
    auditSuccess: async () => {},
    auditFailure: async () => {},
  });
  const register = routeHandler(router, "/register", "post");
  for (const email of [registration.email, "normalized@example.com"]) {
    const result = response();
    await register(bodyRequest({ ...registration, email }), result);
    assert.equal(result.statusCode, 409);
    assert.equal(result.body.errors[0].code, "email_already_registered");
    assert.equal(result.body.errors[0].field, "email");
  }
  assert.equal(hashed, 0);
  const outcomes = [response(), response()];
  await Promise.all(outcomes.map((res) => register(bodyRequest({ ...registration, email: "race@example.com" }), res)));
  assert.deepEqual(outcomes.map((res) => res.statusCode).sort(), [201, 409]);
  assert.equal(outcomes.find((res) => res.statusCode === 409).body.errors[0].field, "email");
  assert.equal(users.records.filter((user) => user.email === "race@example.com").length, 1);
  users.insertOne = async () => { throw Object.assign(new Error("id conflict"), { code: 11000, keyPattern: { id: 1 } }); };
  const failed = response();
  await register(bodyRequest({ ...registration, email: "new@example.com" }), failed);
  assert.equal(failed.statusCode, 500);
  assert.equal(failed.body.errors[0].code, "server_error");
});

test("login matches literal legacy emails and rejects ambiguous matches", async () => {
  const users = accountStore([
    { id: "literal", email: "a+b@example.com", password: "hash" },
    { id: "different", email: "ab@example.com", password: "hash" },
  ]);
  const router = createAuthRouter({
    getUsers: async () => users, comparePassword: async () => true,
    createSession: async (id) => { assert.equal(id, "literal"); return "fixture"; },
    auditSuccess: async () => {}, auditFailure: async () => {},
  });
  const login = routeHandler(router, "/login", "post");
  const request = bodyRequest({ email: "a+b@example.com", password: "password" });
  const literal = response();
  await login(request, literal);
  assert.equal(literal.body.data.user.id, "literal");
  users.records.push({ id: "ambiguous", email: "A+B@EXAMPLE.COM", password: "hash" });
  const ambiguous = response();
  await login(request, ambiguous);
  assert.equal(ambiguous.statusCode, 401);
});

test("Google rejects unverified creation, password collisions and a different linked subject", async () => {
  const users = accountStore([
    { id: "password", email: "A+B@EXAMPLE.COM", password: "password-hash" },
    { id: "linked", email: "linked@example.com", oauth_provider: "google", oauth_sub: "original" },
  ]);
  const create = (email, sub, emailVerified) =>
    findOrCreateGoogleUser({ email, sub, emailVerified }, async () => users);
  await assert.rejects(create("new@example.com", "unverified", false), { code: "google_email_unverified" });
  await assert.rejects(create("a+b@example.com", "new", true), { code: "google_account_conflict" });
  await assert.rejects(create("linked@example.com", "wrong-subject", true), { code: "google_account_conflict" });
  assert.equal((await create("changed@example.com", "original", false)).id, "linked");
  assert.equal(users.records.length, 2);
  assert.equal(users.records[0].oauth_sub, undefined);
  const created = await create("new@example.com", "new-subject", "true");
  assert.equal(users.records.find(({ id }) => id === created.id).normalized_email, "new@example.com");
  assert.equal(created.password, undefined);
  users.insertOne = async () => { throw Object.assign(new Error("Duplicate"), { code: 11000, keyPattern: { email: 1 } }); };
  await assert.rejects(create("racing@example.com", "other", true), { code: "google_account_conflict" });
});

test("Google callback creates a session for a verified account and returns to /signin", async () => {
  const users = accountStore();
  const router = createGoogleAuthRouter({
    getUsers: async () => users, exchangeCode: async () => ({ id_token: "test-token" }),
    verifyToken: async () => ({ email: "new@example.com", sub: "subject", email_verified: true }),
    startSession: async (id) => { assert.equal(id, users.records[0].id); return "fixture"; },
    recordSuccess: async () => {}, recordFailure: async () => {},
  });
  const callback = routeHandler(router, "/callback", "get");
  const res = { ...response(), redirect(url) { this.url = url; } };
  const returnUrl = "http://localhost:5000/signin";
  await callback({ query: { code: "fixture", state: signJwt({ r: returnUrl }) }, headers: {} }, res);
  assert.equal(res.url, returnUrl);
  assert.equal(res.cookies.length, 1);
});

test("session returns the authenticated user without exposing session data", async () => {
  const router = createAuthRouter({
    getUsers: async () => createUsers({
      id: "user-1",
      email: "user@example.com",
      role: "user",
      status: "active",
    }),
    authenticate: (_req, _res, next) => next(),
  });
  const res = response();

  await routeHandler(router, "/session", "get")(
    { user: { user_id: "user-1", role: "user" } },
    res,
  );

  assert.deepEqual(res.body, {
    statusCode: 200,
    data: { user: {
      id: "user-1", email: "user@example.com", role: "user",
      first_name: null, last_name: null, full_name: null, mobile_no: null,
      address: { line1: null, line2: null, city: null, state: null, postal_code: null, country: null, country_id: null, state_id: null, city_id: null },
      image: null, authMethods: { google: false, password: false },
    } },
    message: "Session restored",
    success: true,
  });
});

test("login keeps invalid credentials at 401 with a structured code", async () => {
  const router = createAuthRouter({
    getUsers: async () => createUsers(null),
    auditFailure: async () => {},
  });
  const res = response();

  await routeHandler(router, "/login", "post")(
    { body: { email: "missing@example.com", password: "wrong" }, headers: {} },
    res,
  );

  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    statusCode: 401,
    message: "Invalid email or password",
    success: false,
    errors: [{ code: "invalid", message: "Invalid email or password" }],
  });
  const missing = response();
  await routeHandler(router, "/login", "post")({ body: { email: "example@example.com" }, headers: {} }, missing);
  assert.equal(missing.statusCode, 400);
  assert.deepEqual(missing.body.errors.map(({ field, code }) => ({ field, code })), [{ field: "password", code: "bad_request" }]);
});

test("logout revokes when possible always clears the cookie and returns 204", async () => {
  const revoked = [];
  const router = createAuthRouter({
    readSessionToken: () => "raw-session",
    resolveSession: async () => ({ user_id: "user-1" }),
    revokeSession: async (token) => revoked.push(token),
    clearSessionCookie: (res) => res.clearCookie("pm_session"),
    auditSuccess: async () => {},
  });
  const res = response();

  await routeHandler(router, "/logout", "post")(
    { headers: {}, user: { user_id: "user-1", role: "user" } },
    res,
  );

  assert.deepEqual(revoked, ["raw-session"]);
  assert.deepEqual(res.cleared[0], ["pm_session"]);
  assert.equal(res.statusCode, 204);
});
