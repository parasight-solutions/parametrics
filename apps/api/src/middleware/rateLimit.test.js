import test from "node:test";
import assert from "node:assert/strict";

import {
  buildRateLimitKey,
  checkRateLimit,
  createRateLimiter,
  getClientIdentity,
  registrationRateLimit,
  resolveRateLimitConfig,
} from "./rateLimit.js";

test("resolveRateLimitConfig uses safe defaults", () => {
  const cfg = resolveRateLimitConfig({});
  assert.equal(cfg.windowSeconds, 600);
  assert.equal(cfg.limits.auth, 10);
  assert.equal(cfg.limits.oauth, 20);
  assert.equal(cfg.limits.upload, 30);
  assert.equal(cfg.limits.sync, 10);
  assert.equal(cfg.limits.generation, 20);
  assert.equal(cfg.limits.mutation, 120);
  assert.equal(cfg.limits.report_comparison, 30);
});

test("registration limits one Express IP to five requests even as forwarded headers change", () => {
  const res = {
    headers: {},
    set(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let allowed = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    registrationRateLimit({
      ip: "203.0.113.90", headers: { "x-forwarded-for": `198.51.100.${attempt + 1}` },
    }, res, () => { allowed++; });
  }
  assert.equal(allowed, 5);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.errors[0].code, "rate_limited");
  assert.ok(Number(res.headers["Retry-After"]) > 0);
});

test("resolveRateLimitConfig honors env overrides", () => {
  const cfg = resolveRateLimitConfig({
    RATE_LIMIT_WINDOW_SECONDS: "60",
    RATE_LIMIT_AUTH_MAX: "3",
    RATE_LIMIT_REPORT_COMPARISON_MAX: "7",
  });
  assert.equal(cfg.windowSeconds, 60);
  assert.equal(cfg.limits.auth, 3);
  assert.equal(cfg.limits.report_comparison, 7);
});

test("createRateLimiter uses the report_comparison bucket and key", () => {
  const store = new Map();
  const limiter = createRateLimiter({
    action: "report_comparison",
    max: 1,
    windowSeconds: 60,
    store,
    now: () => 1000,
  });

  const req = { user: { user_id: "user_x" }, ip: "203.0.113.1", headers: {} };
  const res = {
    headers: {},
    statusCode: 200,
    body: null,
    set(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };

  let nextCount = 0;
  limiter(req, res, () => { nextCount += 1; });
  limiter(req, res, () => { nextCount += 1; });

  assert.equal(nextCount, 1);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.errors[0].code, "rate_limited");
  assert.equal(Array.from(store.keys())[0], "report_comparison:user:user_x");
});

test("keying prefers authenticated user id over IP", () => {
  const req = {
    user: { user_id: "user_1" },
    ip: "203.0.113.10",
    headers: {},
  };
  assert.equal(getClientIdentity(req), "user:user_1");
  assert.equal(buildRateLimitKey({ action: "sync", req }), "sync:user:user_1");
});

test("keying falls back to IP", () => {
  const req = {
    ip: "203.0.113.10",
    headers: {},
  };
  assert.equal(getClientIdentity(req), "ip:203.0.113.10");
  assert.equal(buildRateLimitKey({ action: "auth", req }), "auth:ip:203.0.113.10");
});

test("checkRateLimit returns retry_after_seconds when limited", () => {
  const store = new Map();
  const key = "auth:ip:203.0.113.10";
  const first = checkRateLimit({ key, max: 2, windowSeconds: 10, nowMs: 1000, store });
  const second = checkRateLimit({ key, max: 2, windowSeconds: 10, nowMs: 2000, store });
  const third = checkRateLimit({ key, max: 2, windowSeconds: 10, nowMs: 3000, store });

  assert.equal(first.limited, false);
  assert.equal(second.limited, false);
  assert.equal(third.limited, true);
  assert.equal(third.retryAfterSeconds, 8);
});

test("middleware returns consistent JSON 429", () => {
  const store = new Map();
  const limiter = createRateLimiter({
    action: "auth",
    max: 1,
    windowSeconds: 10,
    store,
    now: () => 1000,
  });

  const req = { ip: "203.0.113.10", headers: {} };
  const res = {
    headers: {},
    statusCode: 200,
    body: null,
    set(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  let nextCount = 0;
  limiter(req, res, () => { nextCount += 1; });
  limiter(req, res, () => { nextCount += 1; });

  assert.equal(nextCount, 1);
  assert.equal(res.statusCode, 429);
  assert.deepEqual(res.body, {
    statusCode: 429,
    message: "Too many requests",
    success: false,
    errors: [{
      code: "rate_limited",
      message: "Too many requests",
      details: { retryAfterSeconds: 10 },
    }],
  });
  assert.equal(res.headers["Retry-After"], "10");
});

