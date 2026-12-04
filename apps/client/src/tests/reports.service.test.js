import { expect, test } from "vitest";
import { dashboardReportPayload } from "../services/reports.service";

test("report generation carries only selected location scope and the displayed metrics", () => {
  const payload = dashboardReportPayload("location-1", { metrics: [{ metric: "CALL_CLICKS", total: 7, points: [] }] },
    { startDate: "2026-11-01", endDate: "2026-11-30", organization_id: "foreign" });
  expect(payload.location_id).toBe("location-1");
  expect(payload.date_range).toEqual({ start: "2026-11-01", end: "2026-11-30" });
  expect(payload.dashboard_snapshot.metrics).toEqual([{ metric: "CALL_CLICKS", total: 7 }]);
  expect(payload).not.toHaveProperty("organization_id");
});
