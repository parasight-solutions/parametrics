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

export { BASE_URL, BADGE_STATUS_COLORS };
