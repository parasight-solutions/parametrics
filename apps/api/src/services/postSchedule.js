const ISO_TIMESTAMP_WITH_ZONE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i;

function invalidScheduleError() {
  const error = new Error(
    "scheduleAt must be a future ISO 8601 timestamp with Z or an explicit UTC offset",
  );
  error.code = "invalid_schedule_at";
  error.status = 400;
  error.statusCode = 400;
  return error;
}

function hasValidCalendarDate(input) {
  const [year, month, day] = input.slice(0, 10).split("-").map(Number);
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parsePostScheduleAt(value, { now = new Date() } = {}) {
  if (value == null || value === "") return null;
  const input = String(value).trim();
  if (!ISO_TIMESTAMP_WITH_ZONE.test(input) || !hasValidCalendarDate(input)) {
    throw invalidScheduleError();
  }

  const scheduleAt = new Date(input);
  const currentInstant = now instanceof Date ? now : new Date(now);
  if (
    Number.isNaN(scheduleAt.getTime())
    || Number.isNaN(currentInstant.getTime())
    || scheduleAt.getTime() <= currentInstant.getTime()
  ) {
    throw invalidScheduleError();
  }
  return scheduleAt;
}
