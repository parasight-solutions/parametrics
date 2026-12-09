import { expect, test, vi } from "vitest";
import * as XLSX from "xlsx";

import {
  exportReportComparison,
  formatDashboardCSV,
  formatReportRange,
} from "../utils/exportData";

vi.mock("xlsx", async (importOriginal) => ({
  ...(await importOriginal()),
  writeFile: vi.fn(),
}));

const location = { id: "test-location" };
const firstRange = {
  start: "2026-12-01", end: "2026-12-02", days: 2,
  metrics: [
    { metric: "WEBSITE_CLICKS", total: 5, points: [{ date: "2026-12-01", value: 5 }] },
    { metric: "CALL_CLICKS", total: 0, points: [{ date: "2026-12-02", value: 0 }] },
  ],
};
const secondRange = {
  start: "2026-11-29", end: "2026-11-30", days: 2,
  metrics: [
    { metric: "CALL_CLICKS", total: 2, points: [{ date: "2026-11-29", value: 2 }] },
    { metric: "WEBSITE_CLICKS", total: 3, points: [{ date: "2026-11-30", value: 3 }] },
  ],
};

test("comparison export serializes a single XLSX with a totals summary and two independent detail sheets", () => {
  exportReportComparison({ location, firstRange, secondRange }, "Location: Comparison");

  expect(XLSX.writeFile).toHaveBeenCalledOnce();
  const [book, filename] = XLSX.writeFile.mock.lastCall;
  expect(filename).toBe("Location_ Comparison.xlsx");
  const workbook = XLSX.read(XLSX.write(book, { type: "array", bookType: "xlsx" }));
  expect(workbook.SheetNames).toEqual(["Comparison", "Range 1", "Range 2"]);

  const rows = (sheet) => XLSX.utils.sheet_to_json(workbook.Sheets[sheet], { header: 1, defval: "" });
  expect(rows("Comparison")).toEqual([
    ["Metrics", "Range 1 (2026-12-01 to 2026-12-02)", "Range 2 (2026-11-29 to 2026-11-30)"],
    ["WEBSITE_CLICKS", 5, 3],
    ["CALL_CLICKS", 0, 2],
  ]);
  expect(rows("Range 1").slice(-2)).toEqual([
    ["2026-12-01", 5, ""],
    ["2026-12-02", "", 0],
  ]);
  expect(rows("Range 2").slice(-2)).toEqual([
    ["2026-11-29", 2, ""],
    ["2026-11-30", "", 3],
  ]);
});

test("the single-range Reports CSV reuses Dashboard rows and preserves unobserved points as blank cells", () => {
  const report = formatReportRange(location, firstRange, "ParaMetrics Reports Export");
  expect(report.slice(0, 5)).toEqual([
    ["ParaMetrics Reports Export"],
    ["Location ID", "test-location"],
    ["Range Start", "2026-12-01"],
    ["Range End", "2026-12-02"],
    ["Days", 2],
  ]);
  expect(report.at(-1)).toEqual(["2026-12-02", "", 0]);
  const dashboard = formatDashboardCSV({ location, range: firstRange, metrics: firstRange.metrics });
  expect(dashboard.at(-1)).toEqual(["2026-12-02", 0, 0]);
  expect(dashboard[0]).toEqual(["ParaMetrics Dashboard Export"]);
});
