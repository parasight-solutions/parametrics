import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { MongoClient } from "mongodb";
import { createAuthenticate } from "../middleware/auth.js";
import { consumePasswordReset, deliverPasswordReset, hashResetValue, RESET_PASSWORD_REUSED, RESET_WINDOW_MS, resetLink, validResetToken } from "./passwordReset.js";

test("token encoding is canonical and reset URLs come from a configured origin", () => {
  const token = Buffer.alloc(32, 8).toString("base64url");
  assert.ok(validResetToken(token));
  for (const invalid of [token + "=", token + "\n", token.slice(0, -1) + "B", null, token.slice(1)]) {
    assert.equal(validResetToken(invalid), false);
  }
  const url = new URL(resetLink(token, { APP_URL: "https://example.test", NODE_ENV: "production" }));
  assert.equal(url.pathname, "/reset-password");
  assert.equal(url.searchParams.get("token"), token);
  for (const APP_URL of [undefined, "http://example.test", "https://user@example.test", "https://example.test/path", "https://example.test?x=1", "https://example.test#x"]) {
    assert.throws(() => resetLink(token, { APP_URL, NODE_ENV: "production" }), /reset_url_invalid/);
  }
});

const integration = { skip: process.env.PASSWORD_RESET_INTEGRATION_TEST !== "1", timeout: 20_000 };

test("a linked Google account receives and redeems a first-password reset for all legacy empty password values", async () => {
  for (const credentials of [{}, { password: null }, { password: "" }]) {
    const user = {
      id: "fixture", _id: "row", email: "Google@example.test", oauth_provider: "google", oauth_sub: "subject",
      password_session_version: "old-version", ...credentials,
    };
    const users = {
      findOne: async () => ({ ...user }),
      find: () => ({ limit: () => ({ toArray: async () => [] }) }),
      updateOne: async (filter, update) => {
        assert.equal(filter._id, user._id);
        assert.equal(filter.password, credentials.password ?? null);
        assert.equal(filter.password_session_version, "old-version");
        assert.equal(filter.oauth_provider, "google");
        assert.equal(filter.oauth_sub, "subject");
        if (update.$unset) {
          assert.equal(filter["password_reset.token_hash"], user.password_reset.token_hash);
          assert.equal(update.$set.password_session_retained_hash, null);
          assert.notEqual(update.$set.password_session_version, "old-version");
          assert.equal(update.$currentDate.password_changed_at, true);
          delete user.password_reset;
        }
        Object.assign(user, update.$set);
        return { matchedCount: 1 };
      },
    };
    const token = Buffer.alloc(32).toString("base64url");
    const result = await deliverPasswordReset({
      email: user.email.toLowerCase(), requestedAt: Date.now() - 10, requestId: randomUUID(),
    }, {
      users, generate: () => Buffer.alloc(32),
      buildLink: (value) => resetLink(value, { APP_URL: "https://fixture.test" }),
      sendEmail: async ({ to, text }) => {
        assert.equal(to, user.email);
        assert.ok(text.includes(token));
      },
    });
    assert.equal(result, "accepted");
    assert.equal(user.password_reset.token_hash, hashResetValue(token));
    assert.deepEqual(await consumePasswordReset({ token, newPassword: "Newpassword1!" }, {
      users, comparePassword: () => assert.fail("No password to compare"),
      hashPassword: async () => "new-hash",
    }), { id: user.id });
    assert.equal(user.password_reset, undefined);
    assert.equal(user.password, "new-hash");
    assert.equal(user.oauth_sub, "subject");
  }
});

test("reset delivery skips unsupported, inactive, and ambiguous accounts", async () => {
  const email = "fixture@example.test";
  const linked = { id: "fixture", email, oauth_provider: "google", oauth_sub: "subject" };
  for (const [user, legacyMatches] of [
    [{ email, oauth_provider: "google" }, []],
    [{ ...linked, status: "inactive" }, []],
    [linked, [{ email }]],
  ]) {
    const users = {
      findOne: async () => user,
      find: () => ({ limit: () => ({ toArray: async () => legacyMatches }) }),
      updateOne: () => assert.fail("Ineligible account must not be updated"),
    };
    assert.equal(await deliverPasswordReset({ email, requestedAt: Date.now(), requestId: randomUUID() }, {
      users, sendEmail: () => assert.fail("Ineligible account must not receive mail"),
    }), "skipped");
  }
});

test("reset rejects password reuse without consuming the token, and allows a different password", async () => {
  const token = Buffer.alloc(32).toString("base64url");
  const user = { id: "fixture", password: await bcrypt.hash("Oldpassword1!", 4) };
  let writes = 0;
  const users = {
    findOne: async () => user,
    updateOne: async (filter) => {
      writes++;
      assert.equal(filter.password, user.password);
      assert.equal(filter["password_reset.token_hash"], hashResetValue(token));
      return { matchedCount: 1 };
    },
  };
  const consume = (newPassword) => consumePasswordReset({ token, newPassword }, {
    users, hashPassword: async () => "new-hash",
  });
  assert.equal(await consume("Oldpassword1!"), RESET_PASSWORD_REUSED);
  assert.equal(writes, 0);
  assert.deepEqual(await consume("Newpassword1!"), { id: user.id });
  assert.equal(writes, 1);
});

test("first-password reset loses its write if authenticated setup changed the credential", async () => {
  const token = Buffer.alloc(32).toString("base64url");
  const user = { id: "fixture", oauth_provider: "google", oauth_sub: "subject" };
  const users = {
    findOne: async () => ({ ...user }),
    updateOne: async (filter) => ({
      matchedCount: Number(filter.password === (user.password ?? null) &&
        filter.password_session_version === (user.password_session_version ?? null)),
    }),
  };
  assert.equal(await consumePasswordReset({ token, newPassword: "Newpassword1!" }, {
    users, hashPassword: async () => {
      user.password = "set-through-security";
      user.password_session_version = "setup-version";
      return "reset-hash";
    },
  }), null);
  assert.equal(user.password, "set-through-security");
});

test("MongoDB atomically redeems exactly once, rejects stale issues and invalidates old sessions", integration, async (t) => {
  const client = new MongoClient("mongodb://127.0.0.1:27036", { serverSelectionTimeoutMS: 3000 });
  const db = client.db(`reset_fixture_${randomUUID().replaceAll("-", "")}`);
  await client.connect();
  t.after(async () => {
    try { await db.dropDatabase(); } finally { await client.close(); }
  });
  const users = db.collection("users");
  const email = "account@example.test";
  const oldPassword = await bcrypt.hash("Oldpassword1!", 4);
  await users.insertOne({
    id: "fixture", email, normalized_email: email, password: oldPassword, status: "active",
    password_session_version: "old-version", password_session_retained_hash: "retained-token",
  });
  await users.insertMany([
    { id: "google", email: "google@example.test", oauth_provider: "google" },
    { id: "disabled", email: "disabled@example.test", status: " Disabled ", password: oldPassword },
    { id: "legacy-a", email: "ambiguous@example.test", normalized_email: "ambiguous@example.test", password: oldPassword },
    { id: "legacy-b", email: "Ambiguous@example.test", password: oldPassword },
  ]);

  const sent = [];
  const deliver = (job, overrides = {}) => deliverPasswordReset(job, {
    users,
    buildLink: (token) => resetLink(token, { APP_URL: "https://fixture.test" }),
    sendEmail: async (message) => {
      const url = message.text.match(/https:\/\/[^\s]+/)[0];
      sent.push(new URL(url).searchParams.get("token"));
      assert.equal(message.to, email);
    },
    ...overrides,
  });
  const requestedAt = Date.now() - 100;
  const request = (at, address = email) => ({ requestId: randomUUID(), requestedAt: at, email: address });
  for (const address of ["missing@example.test", "google@example.test", "disabled@example.test", "ambiguous@example.test"]) {
    assert.equal(await deliver(request(requestedAt, address)), "skipped");
  }
  assert.equal(await deliver(request(requestedAt - RESET_WINDOW_MS)), "skipped");
  const first = request(requestedAt - 10);
  assert.equal(await deliver(first), "accepted");
  assert.equal(await deliver(first), "skipped");
  assert.equal(await deliver(request(requestedAt - 20)), "skipped");
  const snapshot = await users.findOne({ id: "fixture" });
  assert.equal(snapshot.password_reset.token_hash, hashResetValue(sent[0]));
  assert.equal(snapshot.password_reset.expires_at - snapshot.password_reset.issued_at, RESET_WINDOW_MS);
  assert.ok(!JSON.stringify(snapshot).includes(sent[0]));

  const later = request(requestedAt);
  assert.equal(await deliver(later), "accepted");
  const consume = (token, opts = {}) => consumePasswordReset({ token, newPassword: "Newpassword1!" }, { users, ...opts });
  assert.equal(await consume(sent[0]), null);
  const changed = await Promise.all([consume(sent[1]), consume(sent[1])]);
  assert.equal(changed.filter(Boolean).length, 1);
  assert.equal(await consume(sent[1]), null);
  assert.equal(await deliver(request(requestedAt + 5)), "skipped");
  const updated = await users.findOne({ id: "fixture" });
  assert.equal(updated.password_reset, undefined);
  assert.equal(updated.password_session_retained_hash, null);
  assert.equal(await bcrypt.compare("Oldpassword1!", updated.password), false);
  assert.equal(await bcrypt.compare("Newpassword1!", updated.password), true);
  const authenticate = createAuthenticate({
    readToken: (req) => req.token,
    resolve: async (token) => ({
      user_id: "fixture", token_hash: token,
      password_session_version: token === "new-token" ? updated.password_session_version : "old-version",
    }),
    findUser: async () => updated,
  });
  for (const token of ["old-token", "retained-token", "late-login", "new-token"]) {
    const res = { status(code) { this.code = code; return this; }, json() {} };
    let allowed = false;
    await authenticate({ token }, res, () => { allowed = true; });
    assert.equal(allowed, token === "new-token");
    if (!allowed) assert.equal(res.code, 401);
  }

  const afterChange = updated.password_changed_at.getTime() + 1;
  const base = Math.max(Date.now(), afterChange);
  const orderClock = () => base + 50;
  let failMail;
  let failedStarted;
  const started = new Promise((resolve) => { failedStarted = resolve; });
  const delivery = deliver(request(base), {
    now: orderClock,
    sendEmail: () => new Promise((_resolve, reject) => { failMail = reject; failedStarted(); }),
  });
  await started;
  assert.equal(await deliver(request(base + 1), { now: orderClock }), "accepted");
  failMail(Object.assign(new Error("fixture"), { code: "smtp_delivery_rejected" }));
  assert.equal(await delivery, "rejected");
  assert.equal((await users.findOne({ id: "fixture" })).password_reset.token_hash, hashResetValue(sent.at(-1)));
  await users.updateOne({ id: "fixture" }, { $set: { "password_reset.expires_at": new Date(0) } });
  assert.equal(await consume(sent.at(-1)), null);
  assert.equal(await deliver(request(base + 2), {
    now: orderClock,
    sendEmail: async () => { throw Object.assign(new Error("fixture"), { code: "smtp_delivery_rejected" }); },
  }), "rejected");
  assert.equal((await users.findOne({ id: "fixture" })).password_reset, undefined);
  assert.equal(await deliver(request(base + 1), { now: orderClock }), "skipped");
  assert.equal(await deliver(request(base + 3), {
    now: orderClock, sendEmail: async () => { throw new Error("ambiguous delivery"); },
  }), "delivery_unknown");
  assert.ok((await users.findOne({ id: "fixture" })).password_reset);
  assert.equal(await deliver(request(base + 4), { now: orderClock }), "accepted");
  assert.equal(await consume(sent.at(-1), {
    hashPassword: async () => {
      await users.updateOne({ id: "fixture" }, { $set: { "password_reset.expires_at": new Date(0) } });
      return "not-written";
    },
  }), null);
  assert.equal((await users.findOne({ id: "fixture" })).password, updated.password);
});

test("Redis enforces shared reset limits and the BullMQ producer delivers only opaque job metadata", integration, async (t) => {
  assert.equal(process.env.REDIS_HOST, "127.0.0.1");
  assert.equal(process.env.REDIS_PORT, "6397");
  const { Worker } = await import("bullmq");
  const { connection, redisOptions } = await import("../lib/queues.js");
  const { PASSWORD_RESET_QUEUE, checkPasswordResetLimit, enqueuePasswordReset, closePasswordResetQueue } =
    await import("../lib/passwordResetQueue.js");
  t.after(async () => {
    await closePasswordResetQueue();
    connection.disconnect();
  });
  const fixture = randomUUID();
  const email = `redis-fixture-${fixture}@example.test`;
  for (let i = 0; i < 3; i++) assert.equal(await checkPasswordResetLimit("forgot", fixture, email), 0);
  assert.ok(await checkPasswordResetLimit("forgot", "another-ip", email) > 0);
  for (let i = 0; i < 2; i++) {
    assert.equal(await checkPasswordResetLimit("forgot", fixture, `${i}-${email}`), 0);
  }
  assert.ok(await checkPasswordResetLimit("forgot", fixture, `blocked-${email}`) > 0);
  for (let i = 0; i < 10; i++) assert.equal(await checkPasswordResetLimit("reset", fixture), 0);
  assert.ok(await checkPasswordResetLimit("reset", fixture) > 0);
  assert.deepEqual(await connection.keys(`*${email}*`), []);
  const job = { email, requestedAt: Date.now(), requestId: randomUUID() };
  let received;
  const completed = new Promise((resolve) => { received = resolve; });
  const worker = new Worker(PASSWORD_RESET_QUEUE, async ({ data }) => { received(data); }, { connection: redisOptions });
  try {
    await enqueuePasswordReset(job);
    assert.deepEqual(await completed, job);
  } finally {
    await worker.close();
  }
});
