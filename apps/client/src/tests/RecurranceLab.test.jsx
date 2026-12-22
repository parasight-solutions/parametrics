// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import RecurranceLab from "../pages/private/RecurranceLab";
import { LocationContext } from "../context/location/useLocation";
import { NotificationContext } from "../context/notification/useNotify";
import { recurrenceEndpoints } from "../services/recurrence.service";

vi.mock("../components/ui/CustomSelect", () => ({
  default: ({ id, value, onChange, options }) => (
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  ),
}));

const rule = {
  schedule_revision: 3,
  enabled: true, frequency: "weekly", count: 5, mode: "auto",
  timezone: "Asia/Kolkata", start_date: "2026-11-01", end_date: "2026-12-31",
  window_start: "12:00", window_end: "18:00", template_summary: "Post instructions",
};
const preview = {
  status: "active", timezone: rule.timezone, today: { scheduledCount: 2, generatedCount: 1, slots: [] },
  nextSlot: { plannedFor: "2026-12-04T09:30:00Z" }, upcoming: [{ date: "2026-12-05", count: 1 }],
};
const notify = { msgSuccess: vi.fn(), msgWarning: vi.fn(), msgError: vi.fn(), msgInfo: vi.fn() };
let container;
let root;
const button = (label) => [...container.querySelectorAll("button")].find(({ textContent }) => textContent.trim() === label);
const generate = () => button("Generate Today's Posts");
const field = (id) => container.querySelector(`#${id}`);

function show(locationId = "loc", timezone = "Asia/Kolkata") {
  return act(async () => root.render(
    <MemoryRouter>
      <LocationContext.Provider value={{ activeLocation: locationId, timezone }}>
        <NotificationContext.Provider value={{ notify }}>
          <RecurranceLab />
        </NotificationContext.Provider>
      </LocationContext.Provider>
    </MemoryRouter>,
  ));
}

function change(id, value) {
  return act(async () => {
    const input = field(id);
    if (input instanceof HTMLSelectElement) {
      input.value = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(recurrenceEndpoints, "getRule").mockResolvedValue({ data: { rule } });
  vi.spyOn(recurrenceEndpoints, "getSchedule").mockResolvedValue({ data: preview });
  vi.spyOn(recurrenceEndpoints, "getPosts").mockResolvedValue({ data: { posts: [], total: 0, totalPages: 0 } });
  vi.spyOn(recurrenceEndpoints, "saveRule").mockResolvedValue({ data: { rule }, message: "Saved" });
  vi.spyOn(recurrenceEndpoints, "generateToday");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("renders calendar fields, live unsaved summary, mode guidance, and saved preview", async () => {
  await show();
  expect(field("rule-start-date").value).toBe("2026-11-01");
  expect(field("rule-end-date").value).toBe("2026-12-31");
  expect(container.textContent).toContain("Posts per week");
  expect(container.textContent).toContain("Saved configuration:");
  expect(container.textContent).toContain("Schedule timezone: Asia/Kolkata (set in AI Profile)");
  expect(container.textContent).toContain("published on Google");
  expect(container.textContent).toContain("2 scheduled, 1 generated");
  expect(container.textContent).toContain("04 Dec, 2026, 03:00 PM");
  expect(container.textContent).toContain("05 Dec, 2026");
  await change("rule-frequency", "yearly");
  await change("rule-mode", "manual");
  expect(container.textContent).toContain("Posts per year");
  expect(container.textContent).toContain("Unsaved schedule:");
  expect(container.textContent).toContain("saved as drafts");
  await act(async () => button("Save rule").click());
  expect(recurrenceEndpoints.saveRule).toHaveBeenCalledWith({ locationId: "loc" }, expect.objectContaining({
    startDate: "2026-11-01", endDate: "2026-12-31", frequency: "yearly", mode: "manual", expectedRevision: 3,
  }));
  expect(recurrenceEndpoints.saveRule.mock.lastCall[1]).not.toHaveProperty("timezone");
  expect(recurrenceEndpoints.getSchedule).toHaveBeenCalledTimes(2);
  expect(recurrenceEndpoints.getPosts).toHaveBeenCalledTimes(2);
});

test("maps the recurrence API's template summary error to the instructions field", async () => {
  recurrenceEndpoints.saveRule.mockRejectedValueOnce({
    message: "Invalid instructions",
    errors: [{ field: "template.summary", message: "Enter posting instructions" }],
  });
  await show();
  await act(async () => button("Save rule").click());
  expect(field("rule-summary").closest(".col-span-2").querySelector("p").textContent).toBe("Enter posting instructions");
  expect(notify.msgError).toHaveBeenCalledWith("Invalid instructions");
});

test("keeps the rule and planned posts visible while timezone-dependent operations are unavailable", async () => {
  await show("loc", null);
  expect(field("rule-start-date").value).toBe("2026-11-01");
  expect(container.textContent).toContain("Schedule timezone: Unavailable");
  expect(container.textContent).toContain("Planned posts");
  expect(button("Save rule").disabled).toBe(true);
  expect(generate().disabled).toBe(true);
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { cancelable: true, bubbles: true })));
  expect(recurrenceEndpoints.saveRule).not.toHaveBeenCalled();
  expect(recurrenceEndpoints.generateToday).not.toHaveBeenCalled();
  expect(recurrenceEndpoints.getSchedule).not.toHaveBeenCalled();
});

test("unchanged saves show an informational message without refreshing schedule or posts", async () => {
  await show();
  recurrenceEndpoints.saveRule.mockResolvedValueOnce({
    data: { rule, unchanged: true }, message: "Recurrence rule is already up to date.",
  });
  await act(async () => button("Save rule").click());
  expect(recurrenceEndpoints.saveRule).toHaveBeenCalledWith({ locationId: "loc" }, expect.objectContaining({ expectedRevision: 3 }));
  expect(notify.msgInfo).toHaveBeenCalledWith("Recurrence rule is already up to date.");
  expect(notify.msgSuccess).not.toHaveBeenCalled();
  expect(recurrenceEndpoints.getSchedule).toHaveBeenCalledTimes(1);
  expect(recurrenceEndpoints.getPosts).toHaveBeenCalledTimes(1);
});

test("blocks reversed dates and explains legacy configuration", async () => {
  recurrenceEndpoints.getRule.mockResolvedValue({ data: { rule: { ...rule, start_date: null, end_date: null } } });
  recurrenceEndpoints.getSchedule.mockResolvedValue({ data: { status: "needs_dates" } });
  await show();
  expect(generate().disabled).toBe(true);
  expect(container.textContent).toContain("Set start and end dates");
  await change("rule-start-date", "2026-12-20");
  await change("rule-end-date", "2026-12-10");
  await act(async () => button("Save rule").click());
  expect(recurrenceEndpoints.saveRule).not.toHaveBeenCalled();
  expect(container.textContent).toContain("End date must be on or after start date.");
});

test("Generate Today queues once, reports the API outcome, and refreshes preview", async () => {
  const pending = Promise.withResolvers();
  recurrenceEndpoints.generateToday.mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce({ message: "No future slots.", errors: [{ code: "recurrence_no_future_slots" }] });
  await show();
  await act(async () => generate().click());
  expect(generate().disabled).toBe(true);
  await act(async () => generate().click());
  expect(recurrenceEndpoints.generateToday).toHaveBeenCalledExactlyOnceWith({ locationId: "loc" });
  await act(async () => pending.resolve({ data: { queued: 1 }, message: "1 post queued for generation." }));
  expect(notify.msgSuccess).toHaveBeenCalledWith("1 post queued for generation.");
  expect(recurrenceEndpoints.getSchedule).toHaveBeenCalledTimes(2);
  await act(async () => generate().click());
  expect(notify.msgWarning).toHaveBeenCalledWith("No future slots.");
  expect(recurrenceEndpoints.getSchedule).toHaveBeenCalledTimes(2);
});

test("switching locations cancels the previous preview and ignores a late response", async () => {
  const pending = Promise.withResolvers();
  recurrenceEndpoints.getSchedule.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ data: { status: "disabled" } });
  await show();
  expect(container.querySelector('[aria-label="Loading schedule"]')).toBeTruthy();
  const signal = recurrenceEndpoints.getSchedule.mock.calls[0][1];
  await show("other");
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve({ data: preview }));
  expect(container.textContent).toContain("Disabled");
  expect(container.textContent).not.toContain("2 scheduled");
});
