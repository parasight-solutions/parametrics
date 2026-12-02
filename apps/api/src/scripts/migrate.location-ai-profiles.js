import { MongoClient } from "mongodb";

import {
  applyLocationAiProfileMigration,
  buildLocationAiProfileMigrationManifest,
} from "../services/locationAiProfileMigration.js";
import { resolveLocationAiProfileMigrationCli } from "../services/locationAiProfileMigrationCli.js";

function usage() {
  console.error("Dry-run: npm run migrate:location-ai-profiles -- --db <db> --user-id <id> [--location-id <id>]");
  console.error("Remote: set LOCATION_AI_PROFILE_MIGRATION_MONGODB_URI and add --allow-remote-migration");
  console.error("Apply: add --apply --confirm-db <db> --backup-confirmed --approve-location-ai-profile-migration --manifest-sha256 <dry-run checksum>");
}

let config;
try {
  config = resolveLocationAiProfileMigrationCli({ argv: process.argv.slice(2), env: process.env });
} catch (error) {
  console.error(`${error.code || "location_ai_profile_configuration_invalid"}: ${error.message}`);
  usage();
  process.exitCode = 2;
}

if (config) {
  const client = new MongoClient(config.uri);
  try {
    await client.connect();
    const dependencies = { db: client.db(config.databaseName) };
    const result = config.apply
      ? await applyLocationAiProfileMigration(config.target, config.manifestChecksum, dependencies)
      : await buildLocationAiProfileMigrationManifest(config.target, dependencies);
    process.stdout.write(`${JSON.stringify({
      database: config.databaseName,
      mode: config.apply ? "apply" : "dry-run",
      connection: config.remote ? "explicit-environment-remote" : "local",
      ...result,
    }, null, 2)}\n`);
  } catch (error) {
    const code = String(error.code || "");
    console.error(code.startsWith("location_ai_profile_")
      ? `${code}: ${error.message}`
      : "location_ai_profile_migration_failed: database operation failed");
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
}
