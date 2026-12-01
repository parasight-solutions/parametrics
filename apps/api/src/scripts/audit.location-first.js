import { MongoClient } from "mongodb";
import dotenv from "dotenv";

import { runLocationFirstAudit } from "../services/locationFirstAudit.js";
import { getApiEnvCandidates } from "../startup/envPaths.js";

if (!process.env.MONGODB_URI && !process.env.MONGO_URI) {
  const [envPath] = getApiEnvCandidates();
  if (envPath) dotenv.config({ path: envPath });
}

function argument(name) {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => value.startsWith(prefix));
  if (inline) return inline.slice(prefix.length).trim();
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? String(process.argv[index + 1] || "").trim() : "";
}

const databaseName = argument("db");
if (!databaseName) {
  console.error("Usage: npm run audit:location-first -- --db <database-name>");
  process.exitCode = 2;
} else {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI || "mongodb://localhost:27017";
  const client = new MongoClient(uri);
  try {
    await client.connect();
    const result = await runLocationFirstAudit(client.db(databaseName));
    process.stdout.write(`${JSON.stringify({ database: databaseName, mode: "read-only", ...result }, null, 2)}\n`);
  } finally {
    await client.close();
  }
}
