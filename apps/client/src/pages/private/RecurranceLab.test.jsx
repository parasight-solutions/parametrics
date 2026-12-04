// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import RecurranceLab from "./RecurranceLab";
import { LocationContext } from "../../context/location/useLocation";
import { NotificationContext } from "../../context/notification/useNotify";
import { recurrenceEndpoints } from "../../services/recurrence.service";

const notify = { msgSuccess: vi.fn(), msgWarning: vi.fn(), msgError: vi.fn() };
let container;
let root;
let planNow;
let getPosts;

function planButton() {
  return [...container.querySelectorAll("button")].find(({ textContent }) => textContent.trim() === "Plan now");
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(recurrenceEndpoints, "getRule").mockResolvedValue({ data: { rule: { enabled: true } } });
  vi.spyOn(recurrenceEndpoints, "getProfile").mockResolvedValue({ data: { profile: {} } });
  getPosts = vi.spyOn(recurrenceEndpoints, "getPosts").mockResolvedValue({ data: { posts: [] } });
  planNow = vi.spyOn(recurrenceEndpoints, "planNow");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(
    <LocationContext.Provider value={{ activeLocation: "location-1" }}>
      <NotificationContext.Provider value={{ notify }}>
        <RecurranceLab />
      </NotificationContext.Provider>
    </LocationContext.Provider>,
  ));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("Plan Now prevents repeat clicks, reports the saved count, and refreshes posts", async () => {
  const request = Promise.withResolvers();
  planNow.mockReturnValueOnce(request.promise);
  await act(async () => planButton().click());
  expect(planButton().disabled).toBe(true);
  await act(async () => planButton().click());
  expect(planNow).toHaveBeenCalledExactlyOnceWith("location-1");

  getPosts.mockResolvedValueOnce({ data: { posts: [{ id: "planned-1", summary: "Planned draft" }] } });
  await act(async () => request.resolve({ data: { planned: 1 } }));
  expect(notify.msgSuccess).toHaveBeenCalledWith("Planned 1 post.");
  expect(getPosts).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain("Planned draft");
  expect(planButton().disabled).toBe(false);
});

test("no-op, configuration, and backend failures use the appropriate notifications", async () => {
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
  planNow.mockResolvedValueOnce({
    data: { planned: 2, pendingGeneration: 1 },
    message: "Planned 2 posts. Some generation jobs are still pending.",
  });
  await act(async () => planButton().click());
  expect(notify.msgWarning).toHaveBeenCalledWith("Planned 2 posts. Some generation jobs are still pending.");
  expect(notify.msgSuccess).not.toHaveBeenCalled();
  expect(getPosts).toHaveBeenCalledTimes(2);
});
