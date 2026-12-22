// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext } from "../context/auth/useAuth";
import { LocationProvider } from "../context/location/LocationContext";
import { useLocation } from "../context/location/useLocation";
import { NotificationContext } from "../context/notification/useNotify";
import { commonEndpoints } from "../services/common.service";
import { integrationsEndpoints } from "../services/integrations.service";
import { recurrenceEndpoints } from "../services/recurrence.service";
import AIProfile from "../pages/private/AIProfile";

let container;
let root;

function LocationDisplay() {
  const { timezone, activeLocation, timezoneLoading, handleLocationChange, refreshTimezone, refreshLocations } = useLocation();
  return (
    <>
      <output>{activeLocation}:{timezoneLoading ? "loading" : timezone ?? "configure"}</output>
      <button onClick={() => handleLocationChange("b")}>Switch location</button>
      <button onClick={refreshTimezone}>Refresh timezone</button>
      <button onClick={refreshLocations}>Switch workspace</button>
    </>
  );
}

async function show(id, children = null) {
  await act(async () => root.render(
    <AuthContext.Provider value={{ user: id ? { id } : null, isAuthenticated: Boolean(id) }}>
      <LocationProvider><LocationDisplay />{children}</LocationProvider>
    </AuthContext.Provider>,
  ));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "log").mockImplementation(() => {});
  const storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

test("switching workspaces clears the old timezone and uses the server's remembered location", async () => {
  let resolveOld;
  vi.spyOn(integrationsEndpoints, "getSelectedLocations")
    .mockResolvedValueOnce({ data: { scope: "selected", selectionVersion: 1, locations: [{ id: "a" }] } })
    .mockResolvedValueOnce({ data: { scope: "selected", selectionVersion: 2, lastLocationId: "b",
      locations: [{ id: "c" }, { id: "b" }] } });
  const profiles = vi.spyOn(recurrenceEndpoints, "getProfile")
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
    .mockResolvedValueOnce({ data: { timezone: "America/New_York" } });
  const remember = vi.spyOn(integrationsEndpoints, "rememberLocation").mockResolvedValue({ data: {} });
  await show("owner");
  expect(container.querySelector("output").textContent).toBe("a:loading");
  await act(async () => container.querySelectorAll("button")[2].click());
  expect(profiles.mock.calls[0][1].aborted).toBe(true);
  await act(async () => resolveOld({ data: { timezone: "Asia/Kolkata" } }));
  expect(container.querySelector("output").textContent).toBe("b:America/New_York");
  await act(async () => container.querySelector("button").click());
  expect(remember).toHaveBeenCalledWith({ locationId: "b", expectedVersion: 2 });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("location changes discard obsolete timezone responses and profile saves refresh the active zone", async () => {
  vi.spyOn(integrationsEndpoints, "getSelectedLocations").mockResolvedValue({
    data: { scope: "selected", locations: [{ id: "a" }, { id: "b" }] },
  });
  let resolveOldLocation;
  const getProfile = vi.spyOn(recurrenceEndpoints, "getProfile")
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOldLocation = resolve; }))
    .mockResolvedValueOnce({ data: { timezone: "America/New_York" } })
    .mockResolvedValueOnce({ data: { timezone: "Asia/Dubai" } });
  const status = () => container.querySelector("output").textContent;
  await show("first");
  expect(status()).toBe("a:loading");

  await act(async () => container.querySelectorAll("button")[0].click());
  expect(getProfile.mock.calls[0][1].aborted).toBe(true);
  expect(status()).toBe("b:America/New_York");
  await act(async () => resolveOldLocation({ data: { timezone: "Asia/Kolkata" } }));
  expect(status()).toBe("b:America/New_York");

  await act(async () => container.querySelectorAll("button")[1].click());
  expect(status()).toBe("b:Asia/Dubai");
});

test("a different authenticated user never sees the previous user's selected timezone", async () => {
  let resolveScope;
  vi.spyOn(integrationsEndpoints, "getSelectedLocations")
    .mockResolvedValueOnce({ data: { scope: "selected", locations: [{ id: "a" }] } })
    .mockImplementationOnce(() => new Promise((resolve) => { resolveScope = resolve; }));
  vi.spyOn(recurrenceEndpoints, "getProfile")
    .mockResolvedValueOnce({ data: { timezone: "Asia/Kathmandu" } })
    .mockResolvedValueOnce({ data: { timezone: null } });
  const status = () => container.querySelector("output").textContent;
  await show("first");
  expect(status()).toBe("a:Asia/Kathmandu");
  await show("second");
  expect(status()).toBe(":configure");
  await act(async () => resolveScope({ data: { scope: "selected", locations: [{ id: "a" }] } }));
  expect(status()).toBe("a:configure");
});

test("signing in again as the same user waits for fresh location scope", async () => {
  let resolveScope;
  vi.spyOn(integrationsEndpoints, "getSelectedLocations")
    .mockResolvedValueOnce({ data: { scope: "selected", locations: [{ id: "a" }] } })
    .mockImplementationOnce(() => new Promise((resolve) => { resolveScope = resolve; }));
  const getProfile = vi.spyOn(recurrenceEndpoints, "getProfile")
    .mockResolvedValueOnce({ data: { timezone: "Asia/Kathmandu" } })
    .mockResolvedValueOnce({ data: { timezone: "Asia/Kolkata" } });
  const status = () => container.querySelector("output").textContent;
  await show("owner");
  await show(null);
  await show("owner");
  expect(status()).toBe(":configure");
  expect(getProfile).toHaveBeenCalledTimes(1);
  await act(async () => resolveScope({ data: { scope: "selected", locations: [{ id: "a" }] } }));
  expect(status()).toBe("a:Asia/Kolkata");
});

const searchBox = () => document.querySelector('input[aria-label="Search options"]');
const options = () => [...document.querySelectorAll('[role="option"]')];
const press = (element, key) => act(async () => element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
const click = (element) => act(async () => element.click());
async function search(value) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => {
      const input = searchBox();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(300);
    });
  } finally {
    vi.useRealTimers();
  }
}

async function showProfile() {
  vi.spyOn(commonEndpoints, "getTimezones").mockImplementation(async ({ search }) => ({
    data: {
      timezones: search
        ? [{ value: "America/New_York", label: "America/New_York — New York" }, { value: "Asia/Kolkata", label: "Asia/Kolkata" }]
          .filter(({ label }) => label.toLowerCase().includes(search.toLowerCase()))
        : Array.from({ length: 100 }, (_, index) => ({ value: `Zone/${index}`, label: `Zone ${index}` })),
    },
  }));
  vi.spyOn(integrationsEndpoints, "getSelectedLocations").mockResolvedValue({
    data: { scope: "selected", locations: [{ id: "a" }, { id: "b" }] },
  });
  await show("owner", (
    <NotificationContext.Provider value={{ notify: { msgSuccess: vi.fn(), msgError: vi.fn() } }}>
      <AIProfile />
    </NotificationContext.Provider>
  ));
  return container.querySelector("#timezone");
}

test("AI Profile shares the context request, searches the full list, and confirms changes using the saved value", async () => {
  let timezone = "US/Eastern";
  const getProfile = vi.spyOn(recurrenceEndpoints, "getProfile").mockImplementation(async ({ locationId }) => {
    if (locationId === "b") return { data: { timezone: "Custom", profile: { timezone: "Custom", name: "Location B" } } };
    return { data: { timezone, profile: { timezone, name: "Location A", industry: "Retail", language_code: "en-US" } } };
  });
  const saveProfile = vi.spyOn(recurrenceEndpoints, "saveProfile")
    .mockRejectedValueOnce({ errors: [{ code: "timezone_confirmation_required" }] })
    .mockImplementationOnce(async (_, profile) => {
      timezone = profile.timezone;
      return { data: { profile } };
    });
  const select = await showProfile();
  expect(getProfile).toHaveBeenCalledTimes(1);
  expect(select.getAttribute("role")).toBe("combobox");
  expect(container.querySelector("#industry").getAttribute("role")).toBe("combobox");
  expect(select.getAttribute("aria-required")).toBe("true");
  expect(select.textContent).toContain("US/Eastern");

  await press(select, "ArrowDown");
  expect(options()).toHaveLength(101);
  expect(document.querySelector('[role="listbox"]').textContent).not.toContain("Clear selection");
  await search("US/Eastern");
  await click(options()[0]);
  expect(select.textContent).toContain("US/Eastern");

  await press(select, "ArrowDown");
  await search("new york");
  expect(options().map(({ textContent }) => textContent)).toEqual([
    expect.stringContaining("US/Eastern"), expect.stringContaining("America/New_York"),
  ]);
  await press(searchBox(), "ArrowDown");
  expect(document.activeElement).toBe(options()[0]);
  await press(document.activeElement, "Escape");
  expect(select.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(select);

  await press(select, "ArrowDown");
  await search("kolkata");
  await press(searchBox(), "ArrowDown");
  await press(document.activeElement, "ArrowDown");
  await press(document.activeElement, "Enter");
  expect(select.textContent).toContain("Asia/Kolkata");
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(saveProfile).toHaveBeenLastCalledWith({ locationId: "a" }, expect.objectContaining({
    timezone: "Asia/Kolkata", expectedTimezone: "US/Eastern", confirmTimezoneChange: false,
  }));
  const dialog = container.querySelector("dialog");
  expect(dialog.open).toBe(true);
  await click([...dialog.querySelectorAll("button")].find((button) => button.textContent.trim() === "Change timezone"));
  expect(saveProfile).toHaveBeenLastCalledWith({ locationId: "a" }, expect.objectContaining({
    timezone: "Asia/Kolkata", expectedTimezone: "US/Eastern", confirmTimezoneChange: true,
  }));
  expect(getProfile).toHaveBeenCalledTimes(2);
  expect(select.textContent).toContain("Asia/Kolkata");

  await click(container.querySelector("button"));
  expect(container.querySelector("#name").value).toBe("Location B");
  expect(container.querySelector("#timezone").textContent).toContain("Select timezone");
});

test("AI Profile displays backend keyword validation on the comma-separated input", async () => {
  vi.spyOn(recurrenceEndpoints, "getProfile").mockResolvedValue({
    data: { timezone: "Asia/Kolkata", profile: { name: "Location A", timezone: "Asia/Kolkata", industry: "Retail", language_code: "en-US" } },
  });
  vi.spyOn(recurrenceEndpoints, "saveProfile").mockRejectedValue({
    message: "Invalid keywords", errors: [{ field: "keywords", message: "Use shorter keywords" }],
  });
  await showProfile();
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const keywords = container.querySelector("#keywords");
  expect(document.getElementById(keywords.getAttribute("aria-describedby")).textContent).toBe("Use shorter keywords");
});

test("AI Profile accepts a tapped IANA option found by resource name", async () => {
  vi.spyOn(recurrenceEndpoints, "getProfile").mockResolvedValue({ data: { timezone: null } });
  const select = await showProfile();
  await click(select);
  await search("New_York");
  const [option] = options();
  await act(async () => {
    option.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
    option.dispatchEvent(new PointerEvent("pointerup", { pointerType: "touch", bubbles: true }));
    option.click();
  });
  expect(select.textContent).toContain("America/New_York");
});
