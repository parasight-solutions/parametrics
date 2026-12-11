import { parseCalendarDate } from "./dateAndTime";

function isoInstant(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(
      value,
    ) ||
    !parseCalendarDate(value.slice(0, 10))
  )
    return "";
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) ? instant.toISOString() : "";
}

export function postPublicationInstant(post) {
  return post.status === "published"
    ? isoInstant(post.published_at) || isoInstant(post.provider_created_at)
    : "";
}

export function isProviderPostUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    return new URL(value.trim()).protocol === "https:";
  } catch {
    return false;
  }
}

export const postsCsvColumns = [
  ["Summary", (post) => post.summary],
  [
    "Location",
    (post) =>
      post.location?.title === post.location?.id ? "" : post.location?.title,
  ],
  ["Status", (post) => post.status],
  ["Scheduled At (UTC)", (post) => isoInstant(post.scheduled_at)],
  ["Posted At (UTC)", postPublicationInstant],
  [
    "Google Post URL",
    (post) =>
      isProviderPostUrl(post.provider_post_url)
        ? post.provider_post_url.trim()
        : "",
  ],
  [
    "Error",
    (post) => {
      if (post.status === "failed") return "Post publishing failed";
      if (post.provider_error || post.paused_reason) return "Publishing issue";
      return "";
    },
  ],
];

export function reviewsCsvColumns(locationName) {
  return [
    ["Review Created At (UTC)", (review) => isoInstant(review.createTime)],
    [
      "Reviewer",
      (review) => review.reviewer?.displayName || review.reviewer?.name,
    ],
    ["Star Rating", (review) => review.starRating],
    ["Review", (review) => review.comment],
    [
      "Reply Status",
      (review) =>
        typeof review.reviewReply?.comment === "string" &&
        review.reviewReply.comment.trim()
          ? "Replied"
          : "Unreplied",
    ],
    ["Reply", (review) => review.reviewReply?.comment],
    [
      "Reply Updated At (UTC)",
      (review) => isoInstant(review.reviewReply?.updateTime),
    ],
    ["Location", () => locationName],
  ];
}
