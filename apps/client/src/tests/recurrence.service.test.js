import { expect, test, vi } from "vitest";
import api from "../services/api.service";
import { buildRecurrenceRulePayload, recurrenceEndpoints } from "../services/recurrence.service";

vi.mock("../services/api.service", () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const rule = { enabled: true, frequency: "daily", count: "2", timezone: "UTC",
  startDate: "2026-11-01", endDate: "2026-12-31", windowStart: "10:00", windowEnd: "18:00", summary: "Write a post" };

test("recurrence edits retain saved template options and use the selected window", () => {
  const result = buildRecurrenceRulePayload(rule, { template_cta_url: "https://example.test", template_language_code: "en" });
  expect(result).toMatchObject({ count: 2, timezone: "UTC", windowStart: "10:00", windowEnd: "18:00",
    template: { callToActionUrl: "https://example.test", languageCode: "en", summary: "Write a post" } });
});

test("recurrence rejects invalid cadence, window and enabled blank instructions", () => {
  expect(() => buildRecurrenceRulePayload({ ...rule, count: 11 }, {})).toThrow("post count");
  expect(() => buildRecurrenceRulePayload({ ...rule, windowEnd: "09:00" }, {})).toThrow("time window");
  expect(() => buildRecurrenceRulePayload({ ...rule, summary: " " }, {})).toThrow("post instructions");
  expect(() => buildRecurrenceRulePayload({ ...rule, startDate: "2026-11-31" }, {})).toThrow("start and end date");
});

test("preview and early generation send the selected location and forward the preview signal", () => {
  const params = { locationId: "loc" };
  const { signal } = new AbortController();
  recurrenceEndpoints.getSchedule(params, signal);
  expect(api.get).toHaveBeenCalledWith("/recurrence/preview", { params, signal });
  recurrenceEndpoints.generateToday(params);
  expect(api.post).toHaveBeenCalledWith("/recurrence/generate-today", undefined, { params });
});
