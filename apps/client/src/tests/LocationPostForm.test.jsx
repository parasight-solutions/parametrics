// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LocationContext } from "../context/location/useLocation";
import { NotificationContext } from "../context/notification/useNotify";
import PostFormPage from "../pages/private/PostFormPage";
import { postsEndpoints } from "../services/posts.service";

vi.mock("../components/ui/CustomSelect", () => ({ default: () => null }));

const notify = { msgSuccess: vi.fn(), msgError: vi.fn() };
let container;
let root;

async function open(path, timezone) {
  await act(async () => root.render(
    <LocationContext.Provider value={{ activeLocation: "loc", locations: [{ id: "loc" }], timezone }}>
      <NotificationContext.Provider value={{ notify }}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/posts/add" element={<PostFormPage />} />
            <Route path="/posts/:postId/edit" element={<PostFormPage />} />
          </Routes>
        </MemoryRouter>
      </NotificationContext.Provider>
    </LocationContext.Provider>,
  ));
}

async function change(id, value) {
  const input = container.querySelector(id);
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit() {
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.setSystemTime(new Date("2026-11-01T00:00:00Z"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("create sends the location wall time as UTC and retains the input on error", async () => {
  const add = vi.spyOn(postsEndpoints, "addPost").mockRejectedValue({
    message: "Image upload rejected",
    errors: [
      null,
      { field: "imageFile", code: "image_too_large", message: "Image is too large" },
      { field: "locationId", code: "bad_request", message: "Location is required" },
    ],
  });
  await open("/posts/add", "Asia/Kolkata");
  await change("#summary", "Scheduled update");
  await change("#scheduleAt", "2026-11-30T18:00");
  await submit();
  expect(add).toHaveBeenCalledWith(expect.objectContaining({
    scheduleAt: "2026-11-30T12:30:00.000Z", scheduleTimezone: "Asia/Kolkata", publishNow: false,
  }));
  expect(container.querySelector("#scheduleAt").value).toBe("2026-11-30T18:00");
  const imageField = container.querySelector("#imageUrl").closest(".col-span-2");
  expect(imageField.textContent).toContain("Image is too large");
  expect(container.querySelector('label[for="locationId"]').parentElement.parentElement.textContent).toContain("Location is required");
  const fileInput = container.querySelector("#imageFile");
  Object.defineProperty(fileInput, "files", { value: [new File(["image"], "replacement.png", { type: "image/png" })] });
  await act(async () => fileInput.dispatchEvent(new Event("change", { bubbles: true })));
  expect(imageField.textContent).not.toContain("Image is too large");
});

test("edit in a new zone displays the existing instant and preserves it until changed", async () => {
  vi.spyOn(postsEndpoints, "getPost").mockResolvedValue({ data: { post: {
    location_id: "loc", scheduled_at: "2026-11-30T12:30:00.000Z", summary: "Scheduled update",
  } } });
  const update = vi.spyOn(postsEndpoints, "updatePost").mockRejectedValue(new Error("Try again"));
  await open("/posts/post-1/edit", "America/New_York");
  expect(container.querySelector("#scheduleAt").value).toBe("2026-11-30T07:30");
  await submit();
  expect(update).toHaveBeenLastCalledWith("post-1", expect.objectContaining({
    scheduleAt: undefined, scheduled_at: undefined, scheduleTimezone: undefined, publishNow: false,
  }));
  await change("#scheduleAt", "2026-11-30T08:30");
  await submit();
  expect(update).toHaveBeenLastCalledWith("post-1", expect.objectContaining({
    scheduleAt: "2026-11-30T13:30:00.000Z", scheduleTimezone: "America/New_York", publishNow: false,
  }));
});

test("a location without a timezone can still publish immediately", async () => {
  const add = vi.spyOn(postsEndpoints, "addPost").mockResolvedValue({ data: {} });
  await open("/posts/add", null);
  expect(container.querySelector("#scheduleAt").disabled).toBe(true);
  await change("#summary", "Immediate update");
  await submit();
  expect(add).toHaveBeenCalledWith(expect.objectContaining({
    scheduleAt: null, scheduleTimezone: undefined, publishNow: true,
  }));
});

test("without a timezone an existing scheduled post cannot be published accidentally", async () => {
  vi.spyOn(postsEndpoints, "getPost").mockResolvedValue({ data: { post: {
    location_id: "loc", scheduled_at: "2026-11-30T12:30:00.000Z", summary: "Scheduled update",
  } } });
  const update = vi.spyOn(postsEndpoints, "updatePost");
  await open("/posts/post-1/edit", null);
  expect(container.querySelector("#scheduleAt").disabled).toBe(true);
  expect(container.querySelector('button[type="submit"]').disabled).toBe(true);
  await submit();
  expect(update).not.toHaveBeenCalled();
});

test.each(["2027-03-14T02:30", "2027-11-07T01:30"])("rejects the DST wall time %s on the post form", async (wallTime) => {
  const add = vi.spyOn(postsEndpoints, "addPost");
  await open("/posts/add", "America/New_York");
  await change("#summary", "Scheduled update");
  await change("#scheduleAt", wallTime);
  await submit();
  expect(add).not.toHaveBeenCalled();
  expect(container.textContent).toMatch(/valid date and time|occurs twice/);
});
