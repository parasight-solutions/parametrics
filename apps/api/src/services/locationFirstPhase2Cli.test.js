import assert from "node:assert/strict";
import test from "node:test";

import {
  resolveLocationFirstPhase2Cli,
  verifyGoogleAccessReadOnly,
} from "./locationFirstPhase2Cli.js";

const required = [
  "--db", "parametrics",
  "--user-id", "user-1",
  "--location-id", "location-1",
  "--integration-id", "integration-approved",
  "--provider-account", "accounts/103094208499803762981",
  "--provider-location", "locations/4394236421618650033",
];

test("Phase 2 CLI defaults to a local dry-run and contains no inherited general MongoDB URI", () => {
  const config = resolveLocationFirstPhase2Cli({
    argv: required,
    env: { MONGODB_URI: "mongodb+srv://user:secret@production.example/db" },
  });
  assert.equal(config.apply, false);
  assert.equal(config.uri, "mongodb://localhost:27017");
  assert.equal(config.remote, false);
  assert.equal(JSON.stringify(config).includes("secret"), false);
});

test("Phase 2 CLI requires every exact target field", () => {
  for (let index = 0; index < required.length; index += 2) {
    const argv = required.filter((_value, itemIndex) => itemIndex !== index && itemIndex !== index + 1);
    assert.throws(() => resolveLocationFirstPhase2Cli({ argv, env: {} }), (error) => error.code === "phase2_target_required");
  }
});

test("remote Phase 2 URI is accepted only from the explicitly named environment variable with authorization", () => {
  const env = { LOCATION_FIRST_PHASE2_MONGODB_URI: "mongodb+srv://user:secret@cluster.example/parametrics" };
  assert.throws(() => resolveLocationFirstPhase2Cli({ argv: required, env }), (error) =>
    error.code === "phase2_remote_authorization_required" && !error.message.includes("secret"));
  const config = resolveLocationFirstPhase2Cli({ argv: [...required, "--allow-remote-migration"], env });
  assert.equal(config.remote, true);
  assert.equal(config.connectionLabel, "explicit-environment-remote");
  assert.equal(JSON.stringify({ ...config, uri: undefined }).includes("secret"), false);
});

test("URI arguments are rejected so remote credentials cannot enter process arguments", () => {
  assert.throws(() => resolveLocationFirstPhase2Cli({
    argv: [...required, "--uri", "mongodb+srv://user:secret@cluster.example/db"],
    env: {},
  }), (error) => error.code === "phase2_uri_argument_forbidden" && !error.message.includes("secret"));
});

test("apply requires exact database, backup, approval, manifest file, and checksum confirmations", () => {
  const base = [...required, "--apply"];
  assert.throws(() => resolveLocationFirstPhase2Cli({ argv: base, env: {} }), (error) => error.code === "phase2_database_confirmation_required");
  const complete = [
    ...base,
    "--confirm-db", "parametrics",
    "--backup-confirmed",
    "--approve-phase2-migration",
    "--manifest", "phase2-manifest.json",
    "--manifest-sha256", "a".repeat(64),
  ];
  const config = resolveLocationFirstPhase2Cli({ argv: complete, env: {} });
  assert.equal(config.apply, true);
  assert.equal(config.manifestChecksum, "a".repeat(64));
});

test("read-only Google verifier uses a valid existing access token and checks exact account and location", async () => {
  let accountsCalls = 0;
  let locationsCalls = 0;
  const result = await verifyGoogleAccessReadOnly({
    integration: { secrets_json: "encrypted" },
    providerAccountName: "accounts/1",
    providerLocationName: "locations/2",
  }, {
    decryptSecrets: () => ({ access_token: "token", expiry_date: 2_000_000_000 }),
    nowSeconds: () => 1_900_000_000,
    listAccounts: async (token) => { accountsCalls += 1; assert.equal(token, "token"); return { accounts: [{ name: "accounts/1" }] }; },
    listLocations: async (token, account) => { locationsCalls += 1; assert.equal(token, "token"); assert.equal(account, "accounts/1"); return { locations: [{ name: "locations/2" }] }; },
  });
  assert.deepEqual(result, { status: "verified", accountAccessible: true, locationAccessible: true });
  assert.equal(accountsCalls, 1);
  assert.equal(locationsCalls, 1);
});

test("read-only Google verifier reports a blocker instead of refreshing an expired token", async () => {
  let providerCalled = false;
  const result = await verifyGoogleAccessReadOnly({
    integration: { secrets_json: "encrypted" },
    providerAccountName: "accounts/1",
    providerLocationName: "locations/2",
  }, {
    decryptSecrets: () => ({ access_token: "token", refresh_token: "must-not-be-used", expiry_date: 100 }),
    nowSeconds: () => 100,
    listAccounts: async () => { providerCalled = true; },
    listLocations: async () => { providerCalled = true; },
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "read_only_access_token_unavailable");
  assert.equal(providerCalled, false);
  assert.equal(JSON.stringify(result).includes("token"), true); // code/procedure may name token, never its value
  assert.equal(JSON.stringify(result).includes("must-not-be-used"), false);
});
