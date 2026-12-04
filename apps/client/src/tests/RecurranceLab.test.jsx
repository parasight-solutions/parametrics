// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import RecurranceLab from "../pages/private/RecurranceLab";
import { LocationContext } from "../context/location/useLocation";
import { NotificationContext } from "../context/notification/useNotify";
import { recurrenceEndpoints } from "../services/recurrence.service";

vi.mock("../../components/ui/CustomSelect", () => ({
  default: ({ id, value, onChange, options }) => (
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  ),
}));

const notify = { msgSuccess: vi.fn(), msgWarning: vi.fn(), msgError: vi.fn() };
let container;
let root;
let planNow;
let getPosts;

const button = (label) => [...container.querySelectorAll("button")].find(({ textContent }) => textContent.trim() === label);
const planButton = () => button("Plan now");
const list = (posts = [], total = posts.length) => ({
  data: { posts, total, totalPages: Math.ceil(total / 5) },
});

async function showLocation(activeLocation = "location-1") {
  await act(async () => root.render(
    <MemoryRouter>
      <LocationContext.Provider value={{ activeLocation }}>
        <NotificationContext.Provider value={{ notify }}>
          <RecurranceLab />
        </NotificationContext.Provider>
      </LocationContext.Provider>
    </MemoryRouter>,
  ));
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(recurrenceEndpoints, "getRule").mockResolvedValue({
    data: { rule: { enabled: true, template_summary: "Post instructions", timezone: "Asia/Kolkata" } },
  });
  getPosts = vi.spyOn(recurrenceEndpoints, "getPosts").mockResolvedValue(list());
  planNow = vi.spyOn(recurrenceEndpoints, "planNow");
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

test("Plan Now prevents repeat clicks, reports the saved count, and refreshes posts", async () => {
  await showLocation();
  const request = Promise.withResolvers();
  planNow.mockReturnValueOnce(request.promise);
  await act(async () => planButton().click());
  expect(planButton().disabled).toBe(true);
  await act(async () => planButton().click());
  expect(planNow).toHaveBeenCalledExactlyOnceWith("location-1");

  getPosts.mockResolvedValueOnce(list([{ id: "planned-1", summary: "Planned draft" }]));
  await act(async () => request.resolve({ data: { planned: 1 } }));
  expect(notify.msgSuccess).toHaveBeenCalledWith("Planned 1 post.");
  expect(getPosts).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain("Planned draft");
  expect(planButton().disabled).toBe(false);
});

test("no-op, configuration, and backend failures use the appropriate notifications", async () => {
  await showLocation();
  planNow
    .mockRejectedValueOnce({ message: "All slots are already planned.", errors: [{ code: "recurrence_slots_already_planned" }] })
    .mockRejectedValueOnce({ message: "No future slots remain.", errors: [{ code: "recurrence_no_future_slots" }] })
    .mockRejectedValueOnce({ message: "Save a location AI profile.", errors: [{ code: "location_ai_profile_missing" }] })
    .mockRejectedValueOnce({ message: "Unable to save planned posts.", errors: [{ code: "recurrence_planning_failed" }] })
    .mockResolvedValueOnce({ data: { planned: 0 } });
  for (let i = 0; i < 5; i++) await act(async () => planButton().click());

  expect(notify.msgWarning.mock.calls.flat()).toEqual([
    "All slots are already planned.", "No future slots remain.", "No posts were planned.",
  ]);
  expect(notify.msgError.mock.calls.flat()).toEqual(["Save a location AI profile.", "Unable to save planned posts."]);
  expect(notify.msgSuccess).not.toHaveBeenCalled();
  expect(getPosts).toHaveBeenCalledTimes(1);
});

test("saved drafts with pending queue work are refreshed and reported as a warning", async () => {
  await showLocation();
  planNow.mockResolvedValueOnce({
    data: { planned: 2, pendingGeneration: 1 },
    message: "Planned 2 posts. Some generation jobs are still pending.",
  });
  await act(async () => planButton().click());
  expect(notify.msgWarning).toHaveBeenCalledWith("Planned 2 posts. Some generation jobs are still pending.");
  expect(notify.msgSuccess).not.toHaveBeenCalled();
  expect(getPosts).toHaveBeenCalledTimes(2);
});

test("rule loads and can be saved while the child request is pending", async () => {
  const pending = Promise.withResolvers();
  getPosts.mockReturnValueOnce(pending.promise);
  const saveRule = vi.spyOn(recurrenceEndpoints, "saveRule").mockResolvedValue({ data: { rule: { enabled: true } } });
  await showLocation();
  expect(container.querySelector('[aria-label="Loading planned posts"]')).toBeTruthy();
  expect(getPosts).toHaveBeenCalledExactlyOnceWith(
    { locationId: "location-1", page: 1, perPage: 5 }, expect.any(AbortSignal),
  );
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(saveRule).toHaveBeenCalledExactlyOnceWith("location-1", expect.objectContaining({ enabled: true, timezone: "Asia/Kolkata" }));
  await act(async () => pending.resolve(list()));
  expect(container.textContent).toContain("No planned posts yet.");
});

test("refreshes keep the current page and use a fixed page size of five", async () => {
  getPosts.mockResolvedValue(list([], 23));
  await showLocation();
  expect(container.querySelector("#recurring-posts-page-size")).toBeNull();
  await act(async () => button("2").click());
  expect(getPosts.mock.lastCall[0]).toEqual({ locationId: "location-1", page: 2, perPage: 5 });
  await act(async () => button("3").click());
  planNow.mockResolvedValueOnce({ data: { planned: 1 } });
  await act(async () => planButton().click());
  expect(getPosts.mock.lastCall[0]).toEqual({ locationId: "location-1", page: 3, perPage: 5 });

  getPosts.mockRejectedValueOnce({ message: "Could not load this page." });
  await act(async () => button("Refresh posts").click());
  expect(container.querySelector('[role="alert"]').textContent).toContain("Could not load this page.");
  getPosts.mockResolvedValue(list([], 6));
  await act(async () => button("Refresh posts").click());
  expect(getPosts.mock.calls.slice(-2).map(([query]) => query.page)).toEqual([3, 2]);
  expect(getPosts.mock.lastCall[0].perPage).toBe(5);
});

test("location switching aborts the old request and resets pagination", async () => {
  const stale = Promise.withResolvers();
  getPosts.mockResolvedValueOnce(list([{ id: "one", summary: "Only at One" }], 12))
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(list([{ id: "two", summary: "Only at Two" }]));
  await showLocation();
  await act(async () => button("2").click());
  const signal = getPosts.mock.lastCall[1];
  await showLocation("location-2");
  expect(signal.aborted).toBe(true);
  expect(getPosts.mock.lastCall[0]).toEqual({ locationId: "location-2", page: 1, perPage: 5 });
  await act(async () => stale.resolve(list([{ id: "late", summary: "Late result from One" }])));
  expect(container.textContent).not.toMatch(/Only at One|Late result from One/);
  expect(container.textContent).toContain("Only at Two");
});
