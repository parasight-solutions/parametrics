import dayjs from "dayjs";

const LOCAL_DATE_TIME_FORMAT = "YYYY-MM-DDTHH:mm";
const LOCAL_DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function parseLocalSchedule(value) {
  const input = String(value || "").trim();
  if (!LOCAL_DATE_TIME_PATTERN.test(input)) return null;

  const parsed = dayjs(input);
  if (!parsed.isValid() || parsed.format(LOCAL_DATE_TIME_FORMAT) !== input) {
    return null;
  }
  return parsed;
}

export function validateLocalSchedule(value, { now = Date.now() } = {}) {
  if (!value) return true;
  const parsed = parseLocalSchedule(value);
  if (!parsed) return "Select a valid date and time!";
  if (parsed.valueOf() <= now) return "Schedule must be in the future!";
  return true;
}

export function localScheduleToUtc(value, options) {
  const validation = validateLocalSchedule(value, options);
  if (validation !== true) throw new Error(validation);
  return value ? parseLocalSchedule(value).toISOString() : null;
}

export function utcScheduleToLocalInput(value) {
  if (!value) return "";
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format(LOCAL_DATE_TIME_FORMAT) : "";
}

export function getLocalTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "Local timezone";
}
