import api from "./api.service";

export function buildRecurrenceRulePayload(rule, existing) {
  const count = Number(rule.count);
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > (rule.frequency === "daily" ? 10 : 30)
  )
    throw new Error("Enter a valid post count.");
  if (
    !rule.windowStart ||
    !rule.windowEnd ||
    rule.windowStart >= rule.windowEnd
  )
    throw new Error("Select a valid time window.");
  if (rule.enabled && !rule.summary.trim())
    throw new Error("Enter post instructions before enabling recurrence.");
  return {
    enabled: rule.enabled,
    mode: rule.mode,
    frequency: rule.frequency,
    count,
    timezone: rule.timezone,
    windowStart: rule.windowStart,
    windowEnd: rule.windowEnd,
    ai_image_enabled: rule.ai_image_enabled,
    template: {
      summary: rule.summary,
      imageUrl: existing.template_image_url,
      callToActionUrl: existing.template_cta_url,
      callToActionType: existing.template_cta_type,
      languageCode: existing.template_language_code,
      topicType: existing.template_topic_type,
    },
  };
}
export const recurrenceEndpoints = {
  getRule: (locationId, signal) =>
    api.get("/recurrence", { params: { locationId }, signal }),

  saveRule: (locationId, payload) =>
    api.put("/recurrence", payload, { params: { locationId } }),

  getProfile: (locationId, signal) =>
    api.get("/recurrence/profile", { params: { locationId }, signal }),

  saveProfile: (locationId, profile) =>
    api.put(
      "/recurrence/profile",
      {
        ...profile,
        keywords: profile.keywords
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      },
      { params: { locationId } },
    ),

  getPosts: ({ locationId, page, perPage }, signal) =>
    api.get("/recurrence/posts", { params: { locationId, page, perPage }, signal }),

  planNow: (locationId) =>
    api.post("/recurrence/plan-now", undefined, { params: { locationId } }),
};
