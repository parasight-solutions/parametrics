import { execFileSync } from "node:child_process";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import {
  getLocalTimeZone,
  validateLocalSchedule,
} from "../utils/postSchedule";

const moduleUrl = pathToFileURL(
  fileURLToPath(new URL("../utils/postSchedule.js", import.meta.url)),
).href;

function runInTimezone(timeZone, localValue, utcValue) {
  const script = `
    import { localScheduleToUtc, utcScheduleToLocalInput } from ${JSON.stringify(moduleUrl)};
    import { formatDateInAlphaNumericWithTime } from ${JSON.stringify(new URL("../utils/dateAndTime.js", import.meta.url).href)};
    console.log(JSON.stringify({
      utc: localScheduleToUtc(${JSON.stringify(localValue)}, { now: 0 }),
      local: utcScheduleToLocalInput(${JSON.stringify(utcValue)}),
      display: formatDateInAlphaNumericWithTime(${JSON.stringify(utcValue)}),
    }));
  `;
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { ...process.env, TZ: timeZone },
  }));
}

describe("post scheduling timezone conversion", () => {
  it.each([
    ["Asia/Kolkata", "2026-11-30T18:00", "2026-11-30T12:30:00.000Z"],
    ["UTC", "2026-11-30T18:00", "2026-11-30T18:00:00.000Z"],
    ["America/New_York", "2026-11-30T18:00", "2026-11-30T23:00:00.000Z"],
  ])("round-trips %s local time through the expected UTC instant", (zone, local, utc) => {
    expect(runInTimezone(zone, local, utc)).toEqual({
      utc,
      local,
      display: "30 Nov, 2026, 06:00 PM",
    });
  });

  it("rejects invalid and past local selections", () => {
    expect(validateLocalSchedule("not-a-date", { now: 0 })).toBe("Select a valid date and time!");
    expect(validateLocalSchedule("2026-11-30T18:00", {
      now: Date.parse("2027-01-01T00:00:00.000Z"),
    })).toBe("Schedule must be in the future!");
  });

  it("exposes the browser timezone", () => {
    expect(getLocalTimeZone()).toBeTruthy();
  });
});
