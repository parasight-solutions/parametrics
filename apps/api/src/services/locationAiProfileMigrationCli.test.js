import test from "node:test";
import assert from "node:assert/strict";

import { resolveLocationAiProfileMigrationCli } from "./locationAiProfileMigrationCli.js";

test("profile migration CLI defaults to a local dry-run", () => {
  const config = resolveLocationAiProfileMigrationCli({ argv: ["--db", "parametrics", "--user-id", "user-1"], env: {} });
  assert.equal(config.apply, false);
  assert.equal(config.uri, "mongodb://localhost:27017");
  assert.equal(config.target.userId, "user-1");
});

test("profile migration CLI forbids credentials in process arguments", () => {
  assert.throws(
    () => resolveLocationAiProfileMigrationCli({ argv: ["--db", "parametrics", "--user-id", "user-1", "--uri", "mongodb://secret"] }),
    (error) => error.code === "location_ai_profile_uri_argument_forbidden",
  );
});

test("profile migration apply requires exact database approval and reviewed checksum", () => {
  assert.throws(
    () => resolveLocationAiProfileMigrationCli({
      argv: ["--db", "parametrics", "--user-id", "user-1", "--apply"],
      env: {},
    }),
    (error) => error.code === "location_ai_profile_database_confirmation_required",
  );
  const checksum = "a".repeat(64);
  const config = resolveLocationAiProfileMigrationCli({
    argv: [
      "--db", "parametrics", "--user-id", "user-1", "--apply",
      "--confirm-db", "parametrics", "--backup-confirmed", "--approve-location-ai-profile-migration",
      "--manifest-sha256", checksum,
    ],
    env: {},
  });
  assert.equal(config.apply, true);
  assert.equal(config.manifestChecksum, checksum);
});
