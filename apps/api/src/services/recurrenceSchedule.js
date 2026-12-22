import { DateTime } from "luxon";

export const RECURRENCE_LATE_MS = 10 * 60_000;
const SPACING_MINUTES = 30;
const MAX_DAYS = 366;
const PERIOD = { daily: ["day", "days"], weekly: ["week", "weeks"], monthly: ["month", "months"], yearly: ["year", "years"] };

function invalid(message, field) {
  return Object.assign(new Error(message), { status: 400, code: "invalid_recurrence_schedule", field });
}

// Walk actual instants so nonexistent local minutes are skipped. For repeated
// DST wall times, keep the earlier occurrence only.
function candidates(day, start, end) {
  const list = [];
  const seen = new Set();
  const endOfDay = day.plus({ days: 1 }).startOf("day");
  for (let cursor = day; cursor < endOfDay; cursor = cursor.plus({ minutes: SPACING_MINUTES })) {
    // The window's minute offset is applied in elapsed time. Offset transitions
    // are still checked against wall time below.
    const slot = cursor.plus({ minutes: start % SPACING_MINUTES });
    const minute = slot.hour * 60 + slot.minute;
    if (slot.toISODate() === day.toISODate() && minute >= start && minute <= end && !seen.has(minute)) {
      seen.add(minute);
      list.push(slot);
    }
  }
  return list;
}

function minuteOfDay(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value || "")) throw invalid("Enter a valid posting time window.");
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

export function* recurrenceSlots(rule, { from } = {}) {
  const timezone = rule.timezone;
  const first = DateTime.fromISO(String(rule.start_date ?? ""), { zone: timezone });
  const last = DateTime.fromISO(String(rule.end_date ?? ""), { zone: timezone });
  const invalidStart = !first.isValid || first.toISODate() !== rule.start_date;
  if (invalidStart || !last.isValid || last.toISODate() !== rule.end_date) {
    const field = first.invalidReason === "unsupported zone" ? undefined : invalidStart ? "startDate" : "endDate";
    throw invalid("Enter valid start and end dates in the schedule timezone.", field);
  }
  const length = last.diff(first, "days").days + 1;
  if (length < 1 || length > MAX_DAYS) throw invalid("Choose an inclusive date range of 1–366 days.");
  const start = minuteOfDay(rule.window_start);
  const end = minuteOfDay(rule.window_end);
  if (end <= start) throw invalid("End time must be after start time.");
  const period = PERIOD[rule.frequency];
  const count = Number(rule.count);
  if (!Array.isArray(period) || !Number.isInteger(count) || count < 1 || count > (rule.frequency === "daily" ? 10 : 30)) {
    throw invalid("Enter a valid frequency and posts-per-period count.");
  }
  const [unit, step] = period;
  const fromLocal = from ? DateTime.fromJSDate(from, { zone: timezone }) : first;
  const resumeAt = rule.timezone_resume_at ? new Date(rule.timezone_resume_at).getTime() : -Infinity;
  const cutoff = Math.max(fromLocal.toMillis(), resumeAt);
  for (let periodStart = DateTime.max(first, fromLocal).startOf(unit); periodStart <= last; periodStart = periodStart.plus({ [step]: 1 })) {
    const limit = periodStart.plus({ [step]: 1 });
    const available = [];
    for (let day = DateTime.max(first, periodStart); day < limit && day <= last; day = day.plus({ days: 1 }).startOf("day")) {
      for (const slot of candidates(day, start, end)) {
        if (!available.length || slot.toMillis() - available.at(-1).toMillis() >= SPACING_MINUTES * 60_000) available.push(slot);
      }
    }
    if (available.length < count) {
      throw invalid(`The period containing ${DateTime.max(first, periodStart).toISODate()} cannot fit ${count} posts at least 30 minutes apart.`);
    }
    for (let i = 0; i < count; i++) {
      const index = count === 1 ? Math.floor((available.length - 1) / 2) : Math.round(i * (available.length - 1) / (count - 1));
      const slot = available[index];
      if (slot.toMillis() >= cutoff) yield { date: slot.toISODate(), plannedFor: slot.toJSDate() };
    }
  }
}

export function calculateRecurrenceSchedule(rule) {
  return [...recurrenceSlots(rule)];
}

export function recurrenceDay(now, rule) {
  return DateTime.fromJSDate(now, { zone: rule.timezone }).toISODate();
}

export function recurrenceStatus(rule, now) {
  if (!rule) return "disabled";
  if (!rule.start_date || !rule.end_date || !rule.schedule_revision) return rule.enabled || !rule.schedule_revision ? "needs_dates" : "disabled";
  if (!rule.enabled) return "disabled";
  return recurrenceDay(now, rule) > rule.end_date ? "expired" : "active";
}
