import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezone);

function parseCalendarDate(value) {
  if (typeof value !== "string") return null;
  const date = dayjs.utc(value, "YYYY-MM-DD", true);
  return date.isValid() ? date : null;
}

function locationCalendarToday(timezone) {
  return timezone ? dayjs().tz(timezone).format("YYYY-MM-DD") : "";
}

function calendarRangeStart(endDate, days) {
  return (
    parseCalendarDate(endDate)
      ?.subtract(days - 1, "day")
      .format("YYYY-MM-DD") ?? ""
  );
}

const getTimeDiff = (dateString) => {
  const diffInSeconds = Math.floor(
    dayjs().diff(dayjs(dateString), "second", true),
  );

  const intervals = [
    { label: "year", seconds: 31536000 },
    { label: "month", seconds: 2592000 },
    { label: "week", seconds: 604800 },
    { label: "day", seconds: 86400 },
    { label: "hour", seconds: 3600 },
    { label: "minute", seconds: 60 },
    { label: "second", seconds: 1 },
  ];

  for (const interval of intervals) {
    const count = Math.floor(diffInSeconds / interval.seconds);

    if (count >= 1) {
      return `${count} ${interval.label}${count > 1 ? "s" : ""} ago`;
    }
  }

  return "just now";
};

const formatDateToISO = (date) => {
  return date ? dayjs(date).format("YYYY-MM-DD") : null;
};

const formatDateInAlphaNumeric = (date) => {
  return date ? dayjs(date).format("DD MMM, YYYY") : "";
};

const formatDateInAlphaNumericWithTime = (date, timezone) => {
  if (!date) return "";
  const parsed = dayjs(date);
  return (timezone ? parsed.tz(timezone) : parsed).format(
    "DD MMM, YYYY, hh:mm A",
  );
};

export {
  getTimeDiff,
  formatDateToISO,
  formatDateInAlphaNumeric,
  formatDateInAlphaNumericWithTime,
  parseCalendarDate,
  locationCalendarToday,
  calendarRangeStart,
};
