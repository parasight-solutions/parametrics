import { MongoClient } from "mongodb";
import dotenv from "dotenv";

import { runLocationFirstAudit } from "../services/locationFirstAudit.js";
import { resolveLocationFirstAuditConnection } from "../services/locationFirstAuditCli.js";
import { getApiEnvCandidates } from "../startup/envPaths.js";

if (!process.env.MONGODB_URI && !process.env.MONGO_URI) {
  const [envPath] = getApiEnvCandidates();
  if (envPath) dotenv.config({ path: envPath });
}

let config;
try {
  config = resolveLocationFirstAuditConnection({ argv: process.argv.slice(2), env: process.env });
} catch (error) {
  console.error(`${error?.code || "audit_configuration_invalid"}: ${error?.message || "invalid audit configuration"}`);
  console.error("Local: npm run audit:location-first -- --db <database-name>");
  console.error("Remote: set LOCATION_FIRST_AUDIT_MONGODB_URI from an approved read-only secret source, then add --allow-remote-readonly --confirm-db <same-database-name>");
  process.exitCode = 2;
}
if (config) {
  const client = new MongoClient(config.uri);
  try {
    await client.connect();
    const result = await runLocationFirstAudit(client.db(config.databaseName));
    process.stdout.write(`${JSON.stringify({ database: config.databaseName, connection: config.remote ? "explicit-remote" : "local", mode: "read-only", ...result }, null, 2)}\n`);
  } finally {
    await client.close();
  }
}
