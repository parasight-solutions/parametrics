import test from "node:test";
import assert from "node:assert/strict";

import { createAuthRouter } from "./auth.js";
import googleAuthRouter, { findOrCreateGoogleUser } from "./auth.google.js";
import { verifyJwt } from "../lib/jwt.js";

test("Google sign-in returns to the allowed new UI and preserves the legacy default", (t) => {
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
    [{ returnOrigin: "http://localhost:5000" }, "http://localhost:5000/login"],
    [{}, "http://localhost:3000/login"],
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
    first_name: "Ada", last_name: "Byron", full_name: "Ada Byron",
    password_session_version: "session-version",
  };
  const users = {
    findOne: async () => ({ ...user }),
    updateOne: async (filter, { $set }) => {
      assert.deepEqual(filter, { _id: "db-user" });
      Object.assign(user, $set);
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
  };
}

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
