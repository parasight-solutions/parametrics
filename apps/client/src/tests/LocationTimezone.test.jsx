// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext } from "../context/auth/useAuth";
import { LocationProvider } from "../context/location/LocationContext";
import { useLocation } from "../context/location/useLocation";
import { integrationsEndpoints } from "../services/integrations.service";
import { recurrenceEndpoints } from "../services/recurrence.service";
import TimezonePicker from "../components/ui/TimezonePicker";

let container;
let root;

function LocationDisplay() {
  const { timezone, activeLocation, timezoneLoading, handleLocationChange, refreshTimezone } = useLocation();
  return (
    <>
      <output>{activeLocation}:{timezoneLoading ? "loading" : timezone ?? "configure"}</output>
      <button onClick={() => handleLocationChange("b")}>Switch location</button>
      <button onClick={refreshTimezone}>Refresh timezone</button>
    </>
  );
}

async function show(id) {
  await act(async () => root.render(
    <AuthContext.Provider value={{ user: { id }, isAuthenticated: true }}>
      <LocationProvider><LocationDisplay /></LocationProvider>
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

test("the timezone picker exposes a keyboard combobox and retains a saved IANA alias", async () => {
  await act(async () => root.render(<TimezonePicker value="US/Eastern" />));
  const input = container.querySelector('[role="combobox"]');
  expect(input.getAttribute("aria-label")).toBe("Location timezone");
  expect(container.textContent).toContain("US/Eastern");

  await act(async () => root.render(<TimezonePicker value="Custom" />));
  expect(container.textContent).not.toContain("Custom");
});

test("the timezone picker searches by city and accepts keyboard selection", async () => {
  const selectTimezone = vi.fn();
  await act(async () => root.render(<TimezonePicker onChange={selectTimezone} />));
  const input = container.querySelector('[role="combobox"]');
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "new york");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const options = [...document.querySelectorAll('[role="option"]')];
  expect(options.map(({ textContent }) => textContent)).toEqual([expect.stringContaining("America/New_York")]);
  const pressKey = (key, keyCode) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true });
    Object.defineProperty(event, "keyCode", { value: keyCode });
    input.dispatchEvent(event);
  };
  await act(async () => pressKey("ArrowDown", 40));
  await act(async () => pressKey("Enter", 13));
  expect(selectTimezone).toHaveBeenCalledWith("America/New_York", expect.objectContaining({ value: "America/New_York" }));
});

test("the timezone picker accepts a tapped option", async () => {
  const selectTimezone = vi.fn();
  await act(async () => root.render(<TimezonePicker open onChange={selectTimezone} />));
  const option = [...document.querySelectorAll('[role="option"]')].find(({ textContent }) => textContent === "Asia/Kathmandu");
  await act(async () => {
    option.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
    option.dispatchEvent(new PointerEvent("pointerup", { pointerType: "touch", bubbles: true }));
    option.click();
  });
  expect(selectTimezone).toHaveBeenCalledWith("Asia/Kathmandu", expect.objectContaining({ value: "Asia/Kathmandu" }));
});
