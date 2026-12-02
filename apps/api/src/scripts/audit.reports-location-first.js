import { MongoClient } from "mongodb";
import { auditReportOwnership, resolveReportsAuditOptions } from "../services/reportOwnershipAudit.js";

let client;
try {
  const options = resolveReportsAuditOptions(process.argv.slice(2), process.env);
  client = new MongoClient(options.uri);
  await client.connect();
  console.log(JSON.stringify(await auditReportOwnership(client.db(options.databaseName)), null, 2));
} catch (error) {
  console.error(client ? "Reports ownership audit failed during a database read" : error.message);
  process.exitCode = 1;
} finally {
  await client?.close();
}
