import test from "node:test";
import assert from "node:assert/strict";
import { auditReportOwnership, resolveReportsAuditOptions } from "./reportOwnershipAudit.js";

test("Reports audit uses only reads and refuses apply and implicit remote access", async () => {
  assert.throws(() => resolveReportsAuditOptions(["--db", "db", "--apply"], {}), /read-only/);
  assert.equal(resolveReportsAuditOptions(["--db", "db"], { MONGODB_URI: "mongodb+srv://remote" }).remote, false);
  assert.throws(() => resolveReportsAuditOptions(["--db", "db"], {
    LOCATION_FIRST_REPORTS_AUDIT_MONGODB_URI: "mongodb+srv://remote",
  }), { code: "audit_remote_confirmation_required" });
  const summary = await auditReportOwnership({ collection(name) {
    return { find() {
      if (name === "locations") return { limit: () => ({ toArray: async () => [{ id: "loc" }] }) };
      return name === "reports" ? [] : [
        { requested_by_user_id: "owner", location_id: "loc", outputs: [{ storage_key: "private/path" }] },
        { user_id: "other", requested_by_user_id: "owner", location_id: "loc" },
      ];
    } };
  } });
  assert.deepEqual(summary.report_runs, { counts: { compatible_legacy_location: 1, ambiguous_owner: 1 }, storedOutputs: 1 });
  assert.doesNotMatch(JSON.stringify(summary), /private\/path/);
});
