import test from "node:test";
import assert from "node:assert/strict";

import { readPerformanceDateParams } from "./integrations.google.extras.js";
import { dashboardPeriod } from "../services/googlePerformanceSeries.js";

test("performance series reads only startDate and endDate query parameters", () => {
  assert.deepEqual(
    readPerformanceDateParams({
      startDate: "2026-10-01",
      endDate: "2026-10-31",
      start: "legacy-start",
      end: "legacy-end",
    }),
    {
      startDate: "2026-10-01",
      endDate: "2026-10-31",
    },
  );
});

test("Dashboard retains its UTC fallback, days parameter, and explicit future clamping", () => {
  const now = new Date("2024-03-01T23:55:00Z");
  assert.deepEqual(dashboardPeriod({}, now), { start: "2024-02-01", end: "2024-03-01", days: 30 });
  assert.deepEqual(dashboardPeriod({ startDate: "2022-01-01", days: "2" }, now), {
    start: "2024-02-29", end: "2024-03-01", days: 2,
  });
  assert.deepEqual(dashboardPeriod({ startDate: "2024-02-29", endDate: "2024-03-05" }, now), {
    start: "2024-02-29", end: "2024-03-01", days: 2,
  });
});
