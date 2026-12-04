import { expect, test } from "vitest";
import { buildRecurrenceRulePayload } from "../services/recurrence.service";

const rule = { enabled: true, frequency: "daily", count: "2", timezone: "UTC",
  windowStart: "10:00", windowEnd: "18:00", summary: "Write a post" };

test("recurrence edits retain saved template options and use the selected window", () => {
  const result = buildRecurrenceRulePayload(rule, { template_cta_url: "https://example.test", template_language_code: "en" });
  expect(result).toMatchObject({ count: 2, timezone: "UTC", windowStart: "10:00", windowEnd: "18:00",
    template: { callToActionUrl: "https://example.test", languageCode: "en", summary: "Write a post" } });
});

test("recurrence rejects invalid cadence, window and enabled blank instructions", () => {
  expect(() => buildRecurrenceRulePayload({ ...rule, count: 11 }, {})).toThrow("post count");
  expect(() => buildRecurrenceRulePayload({ ...rule, windowEnd: "09:00" }, {})).toThrow("time window");
  expect(() => buildRecurrenceRulePayload({ ...rule, summary: " " }, {})).toThrow("post instructions");
});
