import { resolveLocationFirstAuditConnection } from "./locationFirstAuditCli.js";

export function resolveReportsAuditOptions(argv, env) {
  if (argv.some((value) => /^--(?:apply|uri)(?:=|$)/.test(value))) {
    throw new Error("Reports audit is read-only and accepts the URI through its dedicated environment variable");
  }
  return resolveLocationFirstAuditConnection({
    argv, env: { LOCATION_FIRST_AUDIT_MONGODB_URI: env.LOCATION_FIRST_REPORTS_AUDIT_MONGODB_URI },
  });
}

export async function auditReportOwnership(db) {
  const summary = {};
  for (const collection of ["reports", "report_runs"]) {
    const counts = {};
    const actorField = collection === "reports" ? "created_by_user_id" : "requested_by_user_id";
    const projection = { user_id: 1, location_id: 1, organization_id: 1, [actorField]: 1 };
    if (collection === "report_runs") projection.outputs = 1;
    let storedOutputs = 0;
    for await (const row of db.collection(collection).find({}, { projection })) {
      const actor = row[actorField];
      const owner = row.user_id ?? actor;
      let status;
      if (typeof owner !== "string" || !owner.trim() || (row.user_id != null && actor != null && actor !== owner)) {
        status = "ambiguous_owner";
      } else if (row.location_id == null) {
        status = row.user_id == null && row.organization_id ? "legacy_organization_only" : "missing_location";
      } else {
        const matches = await db.collection("locations").find(
          { id: row.location_id, user_id: owner, provider: "google" }, { projection: { _id: 1 } },
        ).limit(2).toArray();
        status = matches.length === 1 ? (row.user_id == null ? "compatible_legacy_location" : "canonical")
          : matches.length ? "ambiguous_location" : "missing_or_foreign_location";
      }
      counts[status] = (counts[status] || 0) + 1;
      if (Array.isArray(row.outputs)) storedOutputs += row.outputs.filter((output) => output?.storage_key).length;
    }
    summary[collection] = { counts, storedOutputs };
  }
  return summary;
}
