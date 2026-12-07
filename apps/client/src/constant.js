const BASE_URL = import.meta.env.VITE_APP_BASE_URL;

const BADGE_STATUS_COLORS = {
  scheduled: "yellow",
  queued: "purple",
  publishing: "blue",
  deleting: "red",
  published: "green",
  failed: "red",
  draft: "gray",
};

const TIMEZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Los_Angeles",
  "Australia/Sydney",
  "Custom",
];

const TIMEZONE_OPTIONS = TIMEZONES?.map((t) => ({ value: t, label: t }));

export { BASE_URL, BADGE_STATUS_COLORS, TIMEZONE_OPTIONS };
