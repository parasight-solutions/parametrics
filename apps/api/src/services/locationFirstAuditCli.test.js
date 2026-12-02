import assert from "node:assert/strict";
import test from "node:test";

import { resolveLocationFirstAuditConnection } from "./locationFirstAuditCli.js";

test("audit CLI accepts the documented local command without environment fallback", () => {
  const config = resolveLocationFirstAuditConnection({ argv: ["--db", "parametrics"], env: {} });
  assert.equal(config.databaseName, "parametrics");
  assert.equal(config.uri, "mongodb://localhost:27017");
  assert.equal(config.remote, false);
});

test("audit CLI refuses a remote URI inherited from environment", () => {
  assert.throws(() => resolveLocationFirstAuditConnection({
    argv: ["--db", "parametrics"],
    env: { MONGODB_URI: "mongodb+srv://user:secret@example.mongodb.net/prod" },
  }), (error) => error.code === "audit_remote_environment_uri_rejected" && !error.message.includes("secret"));
});

test("audit CLI requires explicit remote acknowledgement and exact database confirmation", () => {
  const uri = "mongodb+srv://user:secret@example.mongodb.net/prod";
  assert.throws(() => resolveLocationFirstAuditConnection({ argv: ["--db", "parametrics", "--uri", uri], env: {} }), (error) => error.code === "audit_remote_confirmation_required");
  const config = resolveLocationFirstAuditConnection({
    argv: ["--db", "parametrics", "--uri", uri, "--allow-remote-readonly", "--confirm-db", "parametrics"], env: {},
  });
  assert.equal(config.remote, true);
  assert.equal(config.databaseName, "parametrics");
});

test("audit CLI accepts a dedicated remote read-only environment variable without putting credentials in arguments", () => {
  const uri = "mongodb+srv://readonly:secret@example.mongodb.net/prod";
  assert.throws(() => resolveLocationFirstAuditConnection({
    argv: ["--db", "parametrics"],
    env: { LOCATION_FIRST_AUDIT_MONGODB_URI: uri },
  }), (error) => error.code === "audit_remote_confirmation_required" && !error.message.includes("secret"));
  const config = resolveLocationFirstAuditConnection({
    argv: ["--db", "parametrics", "--allow-remote-readonly", "--confirm-db", "parametrics"],
    env: { LOCATION_FIRST_AUDIT_MONGODB_URI: uri },
  });
  assert.equal(config.uri, uri);
  assert.equal(config.remote, true);
  assert.equal(config.databaseName, "parametrics");
});

test("audit CLI rejects malformed or mismatched database confirmation", () => {
  assert.throws(() => resolveLocationFirstAuditConnection({ argv: ["--db", "bad/name"], env: {} }), (error) => error.code === "audit_database_invalid");
  assert.throws(() => resolveLocationFirstAuditConnection({
    argv: ["--db", "parametrics", "--uri", "mongodb://db.internal:27017", "--allow-remote-readonly", "--confirm-db", "other"], env: {},
  }), (error) => error.code === "audit_database_confirmation_mismatch");
});
