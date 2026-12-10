import { parseArgs } from "node:util";
import { MongoClient } from "mongodb";
import { applyGoogleWorkspaceMigration, inspectGoogleWorkspaceMigration } from "../services/googleWorkspaceMigration.js";

try {
  const { values } = parseArgs({ options: {
    db: { type: "string" }, user: { type: "string" }, apply: { type: "boolean" },
    confirm: { type: "string" }, digest: { type: "string" },
  } });
  const { db, user, apply, confirm, digest } = values;
  const uri = process.env.PARAMETRICS_GOOGLE_WORKSPACE_MIGRATION_URI;
  if (!uri || !/^[a-zA-Z0-9_-]+$/.test(db || "") || !user?.trim()) {
    throw new Error("Provide PARAMETRICS_GOOGLE_WORKSPACE_MIGRATION_URI plus explicit --db and --user.");
  }
  if (apply && (confirm !== db || !/^[a-f\d]{64}$/.test(digest || ""))) {
    throw new Error("Apply requires --confirm matching --db and the reviewed dry-run --digest.");
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8_000 });
  try {
    await client.connect();
    const database = client.db(db);
    if (apply) {
      let result;
      await client.withSession((session) => session.withTransaction(async () => {
        result = await applyGoogleWorkspaceMigration(database, user.trim(), digest, session);
      }));
      console.log(JSON.stringify(result, null, 2));
    } else {
      const { status, reason, summary, digest: reviewedDigest } = await inspectGoogleWorkspaceMigration(database, user.trim());
      console.log(JSON.stringify({ mode: "dry-run", status, reason, summary, digest: reviewedDigest }, null, 2));
      if (status === "blocked") process.exitCode = 2;
    }
  } finally {
    await client.close();
  }
} catch (error) {
  const message = ["Migration audit changed. Run the dry-run again.",
    "Provide PARAMETRICS_GOOGLE_WORKSPACE_MIGRATION_URI plus explicit --db and --user.",
    "Apply requires --confirm matching --db and the reviewed dry-run --digest."].includes(error.message)
    ? error.message : `Migration failed (${error.codeName || error.name}).`;
  console.error(message);
  process.exitCode = 1;
}
