import dayjs from "dayjs";
import "./dateAndTime.js";

const FORMAT = "YYYY-MM-DDTHH:mm";
const HOUR = 3_600_000;

function scheduleInstants(value, timezone) {
  if (!timezone || typeof value !== "string") return [];
  const wallTime = dayjs.utc(value, FORMAT, true);
  if (!wallTime.isValid()) return [];
  const naive = wallTime.valueOf();
  // Observe offsets on both sides of any nearby transition and round-trip each candidate.
  const offsets = new Set(
    [-48, -24, 0, 24, 48].map((hours) =>
      dayjs
        .utc(naive + hours * HOUR)
        .tz(timezone)
        .utcOffset(),
    ),
  );
  return [...offsets]
    .map((offset) => dayjs.utc(naive - offset * 60_000))
    .filter((instant) => instant.tz(timezone).format(FORMAT) === value);
}

function getSchedule(value, { timezone, now = Date.now() } = {}) {
  if (!value) return { instant: null };
  if (!timezone) return { error: "Set the location timezone in AI Profile." };
  const matches = scheduleInstants(value, timezone);
  if (!matches.length)
    return { error: "Select a valid date and time in the location timezone." };
  if (matches.length > 1)
    return {
      error:
        "This time occurs twice in the location timezone. Choose a different time.",
    };
  if (matches[0].valueOf() <= now)
    return { error: "Schedule must be in the future!" };
  return { instant: matches[0] };
}

export function validateLocalSchedule(value, options) {
  return getSchedule(value, options).error || true;
}

export function localScheduleToUtc(value, options) {
  const { instant, error } = getSchedule(value, options);
  if (error) throw new Error(error);
  return instant?.toISOString() ?? null;
}

export function utcScheduleToLocalInput(value, timezone) {
  if (!value || !timezone) return "";
  const instant = dayjs.utc(value);
  return instant.isValid() ? instant.tz(timezone).format(FORMAT) : "";
}
