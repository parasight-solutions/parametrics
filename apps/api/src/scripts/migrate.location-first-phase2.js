import fs from "node:fs/promises";

import dotenv from "dotenv";
import { MongoClient } from "mongodb";

import { listAccounts, listLocations } from "../integrations/google.js";
import { decJson } from "../lib/crypto.js";
import {
  applyLocationFirstPhase2Migration,
  buildLocationFirstPhase2Manifest,
  checksumManifest,
} from "../services/locationFirstPhase2Migration.js";
import {
  resolveLocationFirstPhase2Cli,
  verifyGoogleAccessReadOnly,
} from "../services/locationFirstPhase2Cli.js";
import { getApiEnvCandidates } from "../startup/envPaths.js";

const [envPath] = getApiEnvCandidates();
if (envPath) dotenv.config({ path: envPath });

function usage() {
  console.error("Dry-run: npm run migrate:location-first:phase2 -- --db <db> --user-id <id> --location-id <id> --integration-id <id> --provider-account accounts/<id> --provider-location locations/<id> [--manifest-out <file>]");
  console.error("Remote: set LOCATION_FIRST_PHASE2_MONGODB_URI outside process arguments and add --allow-remote-migration");
  console.error("Apply additionally requires --apply --confirm-db <db> --backup-confirmed --approve-phase2-migration --manifest <file> --manifest-sha256 <sha256>");
}

function publicConfig(config) {
  return { database: config.databaseName, connection: config.connectionLabel, mode: config.apply ? "apply" : "dry-run" };
}

async function readReviewedManifest(path, expectedChecksum) {
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(path, "utf8"));
  } catch {
    throw Object.assign(new Error("reviewed manifest could not be read"), { code: "phase2_manifest_unreadable" });
  }
  if (!parsed?.manifest || parsed.checksum !== expectedChecksum || checksumManifest(parsed.manifest) !== expectedChecksum) {
    throw Object.assign(new Error("reviewed manifest checksum does not match its contents"), { code: "phase2_manifest_checksum_mismatch" });
  }
  return parsed;
}

let config;
try {
  config = resolveLocationFirstPhase2Cli({ argv: process.argv.slice(2), env: process.env });
} catch (error) {
  console.error(`${error?.code || "phase2_configuration_invalid"}: ${error?.message || "invalid Phase 2 configuration"}`);
  usage();
  process.exitCode = 2;
}

if (config) {
  const client = new MongoClient(config.uri);
  try {
    if (config.apply) await readReviewedManifest(config.manifestPath, config.manifestChecksum);
    await client.connect();
    const dependencies = {
      db: client.db(config.databaseName),
      verifyGoogleAccess: (input) => verifyGoogleAccessReadOnly(input, {
        decryptSecrets: decJson,
        nowSeconds: () => Math.floor(Date.now() / 1000),
        listAccounts,
        listLocations,
      }),
    };
    if (config.apply) {
      const result = await applyLocationFirstPhase2Migration(config.target, config.manifestChecksum, dependencies);
      process.stdout.write(`${JSON.stringify({ ...publicConfig(config), status: result.status, checksum: result.checksum, selectionVersion: result.selectionVersion || null }, null, 2)}\n`);
    } else {
      const result = await buildLocationFirstPhase2Manifest(config.target, dependencies);
      const output = { ...publicConfig(config), ...result };
      if (config.manifestOutputPath) {
        await fs.writeFile(config.manifestOutputPath, `${JSON.stringify(result, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
      }
      process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    }
  } catch (error) {
    console.error(`${error?.code || "phase2_migration_failed"}: ${error?.message || "Phase 2 migration failed"}`);
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
}
