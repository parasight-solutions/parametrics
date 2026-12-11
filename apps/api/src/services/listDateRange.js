import { DateTime } from "luxon";

function invalidDate(message) {
  return Object.assign(new Error(message), { status: 400, code: "bad_request" });
}

export function readListDateRange({ startDate, endDate }) {
  const read = (value, name) => {
    if (value == null || value === "") return null;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !DateTime.fromISO(value, { zone: "UTC" }).isValid) {
      throw invalidDate(`${name} must be a valid calendar date (YYYY-MM-DD).`);
    }
    return value;
  };
  const start = read(startDate, "Start date");
  const end = read(endDate, "End date");
  if (start && end && start > end) throw invalidDate("Start date must be on or before end date.");
  return start || end ? { start, end } : null;
}

export function listDateBounds({ start, end }, timezone) {
  const nextDay = end && DateTime.fromISO(end, { zone: "UTC" }).plus({ days: 1 }).toISODate();
  const dayStart = (date) => {
    const midnight = DateTime.fromISO(date, { zone: timezone }).startOf("day");
    // A fall-back transition can repeat midnight. The date starts at the first one.
    return new Date(Math.min(...midnight.getPossibleOffsets().map((value) => value.toMillis())));
  };
  return {
    start: start ? dayStart(start) : null,
    end: nextDay ? dayStart(nextDay) : null,
  };
}

const ISO_INSTANT = /^(\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)(?:(\.\d{1,3})\d{0,6})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i;
const toDate = (input) => ({ $convert: { input, to: "date", onError: null, onNull: null } });

// Provider timestamps can be BSON Dates or offset-qualified strings with nanoseconds.
export function storedInstant(field) {
  return { $switch: {
    branches: [
      { case: { $eq: [{ $type: field }, "date"] }, then: field },
      { case: { $eq: [{ $type: field }, "string"] }, then: { $let: {
        vars: { matched: { $regexFind: { input: field, regex: ISO_INSTANT } } },
        in: { $cond: [
          { $ne: ["$$matched", null] },
          { $let: {
            vars: { day: { $substrBytes: [field, 0, 10] } },
            in: { $cond: [
              { $eq: ["$$day", { $dateToString: { date: toDate("$$day"), format: "%Y-%m-%d", timezone: "UTC" } }] },
              toDate({ $concat: [
                { $toUpper: { $arrayElemAt: ["$$matched.captures", 0] } },
                { $ifNull: [{ $arrayElemAt: ["$$matched.captures", 1] }, ""] },
                { $toUpper: { $arrayElemAt: ["$$matched.captures", 2] } },
              ] }),
              null,
            ] },
          } },
          null,
        ] },
      } } },
    ],
    default: null,
  } };
}

export function dateRangeMatch(instant, { start, end }) {
  return { $expr: { $let: {
    vars: { instant },
    in: { $and: [
      { $ne: ["$$instant", null] },
      ...(start ? [{ $gte: ["$$instant", start] }] : []),
      ...(end ? [{ $lt: ["$$instant", end] }] : []),
    ] },
  } } };
}
