import assert from "node:assert/strict";
import test from "node:test";

import { parsePostScheduleAt } from "./postSchedule.js";

test("accepts ISO schedules with Z or an explicit offset and preserves the instant", () => {
  const now = new Date("2026-11-30T10:00:00.000Z");
  assert.equal(
    parsePostScheduleAt("2026-11-30T12:30:00.000Z", { now }).toISOString(),
    "2026-11-30T12:30:00.000Z",
  );
  assert.equal(
    parsePostScheduleAt("2026-11-30T18:00:00+05:30", { now }).toISOString(),
    "2026-11-30T12:30:00.000Z",
  );
});

test("rejects timezone-free, invalid, and past schedules", () => {
  const now = new Date("2026-11-30T12:30:00.000Z");
  for (const value of [
    "2026-11-30T18:00",
    "not-a-date",
    "2027-02-30T12:30:00.000Z",
    "2026-11-30T12:29:59.999Z",
  ]) {
    assert.throws(
      () => parsePostScheduleAt(value, { now }),
      (error) => error?.code === "invalid_schedule_at",
    );
  }
});

test("does not require schedule parsing for immediate publishing", () => {
  assert.equal(parsePostScheduleAt(null), null);
});
