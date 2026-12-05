import api from "./api.service";

import { parseCalendarDate } from "../utils/dateAndTime";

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
  if (rule.enabled || rule.startDate || rule.endDate) {
    const start = parseCalendarDate(rule.startDate);
    const end = parseCalendarDate(rule.endDate);
    if (!start || !end || end.isBefore(start, "day")) {
      throw new Error("Choose a start and end date in order.");
    }
  }
  return {
    expectedRevision: existing.schedule_revision ?? null,
    enabled: rule.enabled,
    mode: rule.mode,
    frequency: rule.frequency,
    count,
    timezone: rule.timezone,
    startDate: rule.startDate || null,
    endDate: rule.endDate || null,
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
  getRule: (params, signal) => api.get("/recurrence", { params, signal }),

  saveRule: (params, payload) => api.put("/recurrence", payload, { params }),

  getProfile: (params, signal) =>
    api.get("/recurrence/profile", { params, signal }),

  saveProfile: (params, profile) =>
    api.put(
      "/recurrence/profile",
      {
        ...profile,
        keywords: profile.keywords
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      },
      { params },
    ),

  getPosts: (params, signal) =>
    api.get("/recurrence/posts", { params, signal }),

  planNow: (params) => api.post("/recurrence/plan-now", undefined, { params }),

  getSchedule: (params, signal) =>
    api.get("/recurrence/preview", { params, signal }),

  generateToday: (params) =>
    api.post("/recurrence/generate-today", undefined, { params }),
};
