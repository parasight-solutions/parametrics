// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext } from "../context/auth/useAuth";
import { NotificationContext } from "../context/notification/useNotify";
import useStates from "../hooks/useStates";
import useTimezones from "../hooks/useTimezones";
import { resolveSavedGeography } from "../hooks/useSavedGeography";
import UserProfile from "../pages/private/UserProfile";
import { commonEndpoints } from "../services/common.service";
import { userEndpoints } from "../services/user.service";

vi.mock("../components/UploadUserImage", () => ({ default: () => null }));

const result = (resource, options, totalPages = options.length ? 1 : 0) => ({
  data: { [resource]: options, pagination: { totalPages } },
});

let container;
let root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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

test("saved names resolve across pages and duplicate exact names remain ambiguous", async () => {
  const signal = new AbortController().signal;
  const load = vi.fn()
    .mockResolvedValueOnce(result("states", [{ id: 1, name: "New Maharashtra" }], 2))
    .mockResolvedValueOnce(result("states", [{ id: 2, name: "Maharashtra" }], 2));
  await expect(resolveSavedGeography(load, "states", "Maharashtra", { countryId: 3 }, signal))
    .resolves.toMatchObject({ option: { value: 2, name: "Maharashtra" } });
  expect(load.mock.calls).toEqual([1, 2].map((page) => [{ page, perPage: 100, countryId: 3, search: "Maharashtra" }, signal]));
  load.mockResolvedValueOnce(result("states", [{ id: 2, name: "Maharashtra" }], 2))
    .mockResolvedValueOnce(result("states", [{ id: 3, name: "Maharashtra" }], 2));
  await expect(resolveSavedGeography(load, "states", "Maharashtra", { countryId: 3 }, signal))
    .resolves.toEqual({ status: "ambiguous" });
  load.mockResolvedValueOnce(result("states", []));
  await expect(resolveSavedGeography(load, "states", "Legacy region", { countryId: 3 }, signal))
    .resolves.toEqual({ status: "missing" });
});

test("lookup requests stay parent-scoped and stale handlers leave the latest loading and error alone", async () => {
  let lookup;
  function States({ countryId }) {
    lookup = useStates(countryId);
    return null;
  }
  const render = (countryId) => act(async () => root.render(<States countryId={countryId} />));
  const first = Promise.withResolvers();
  const oldSearch = Promise.withResolvers();
  const current = Promise.withResolvers();
  const load = vi.spyOn(commonEndpoints, "getStates")
    .mockReturnValueOnce(first.promise).mockReturnValueOnce(oldSearch.promise).mockReturnValueOnce(current.promise)
    .mockResolvedValueOnce(result("states", [{ id: 25, name: "Victoria" }, { id: 26, name: "Victoria" }]));
  await render(undefined);
  await act(async () => { lookup.fetchStates(""); });
  expect(load).not.toHaveBeenCalled();
  await render(1);
  await act(async () => { lookup.fetchStates(""); });
  await act(async () => { lookup.fetchStates("m".repeat(102)); });
  expect(load.mock.calls[0][0]).toEqual({ countryId: 1, search: "", page: 1, perPage: 100 });
  expect(load.mock.calls[1][0].search).toHaveLength(100);
  expect(load.mock.calls[0][1].aborted).toBe(true);
  await render(2);
  expect(lookup.states).toEqual([]);
  expect(load.mock.calls[1][1].aborted).toBe(true);
  await act(async () => { lookup.fetchStates(""); });
  await act(async () => {
    first.resolve(result("states", [{ id: 1, name: "Stale" }]));
    oldSearch.reject(new Error("Stale failure"));
  });
  expect(lookup.statesLoading).toBe(true);
  expect(lookup.error).toBeUndefined();
  await act(async () => current.reject(new Error("Try again")));
  expect(lookup.statesLoading).toBe(false);
  expect(lookup.error).toBe("Try again");
  await act(async () => { lookup.retry(); });
  expect(lookup.states.map(({ value, label }) => [value, label])).toEqual([[25, "Victoria (ID 25)"], [26, "Victoria (ID 26)"]]);
});

test("timezone lookup preserves IANA option values and labels", async () => {
  let lookup;
  function Timezones() {
    lookup = useTimezones("location-a");
    return null;
  }
  const zone = { value: "Asia/Kolkata", label: "Asia/Kolkata" };
  const load = vi.spyOn(commonEndpoints, "getTimezones").mockResolvedValue(result("timezones", [zone]));
  await act(async () => root.render(<Timezones />));
  await act(async () => { lookup.fetchTimezones("kolkata"); });
  expect(load.mock.calls[0][0]).toEqual({ page: 1, perPage: 100, search: "kolkata" });
  expect(lookup.timezones).toEqual([zone]);
});

test("User Profile preserves unresolved saved names, then submits selected geography names", async () => {
  const user = {
    id: "user-1", first_name: "Ada", last_name: "Lovelace", mobile_no: "+919876543210",
    address: { country: "Legacy country", state: "Legacy state", city: "Legacy city" },
  };
  const updateUser = vi.fn();
  const notify = { msgSuccess: vi.fn(), msgError: vi.fn() };
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(userEndpoints, "getCurrentUser").mockResolvedValue({ data: { user } });
  const save = vi.spyOn(userEndpoints, "updateUser").mockImplementation(async (fields) => ({ data: { user: { ...user, ...fields } } }));
  vi.spyOn(commonEndpoints, "getCountries").mockImplementation(async ({ search }) =>
    result("countries", search === "Legacy country" ? [] : [{ id: 10, name: "India" }, { id: 20, name: "Japan" }]));
  const states = vi.spyOn(commonEndpoints, "getStates").mockResolvedValue(result("states", [{ id: 11, name: "Maharashtra" }]));
  const cities = vi.spyOn(commonEndpoints, "getCities").mockResolvedValue(result("cities", [{ id: 12, name: "Mumbai" }]));
  await act(async () => root.render(
    <AuthContext.Provider value={{ user, updateUser }}>
      <NotificationContext.Provider value={{ notify }}><UserProfile /></NotificationContext.Provider>
    </AuthContext.Provider>,
  ));
  const trigger = (name) => container.querySelector(`[aria-label="Location ${name}"]`);
  const select = async (name, label) => {
    await act(async () => trigger(name).click());
    const option = [...document.querySelectorAll('[role="option"]')].find((row) => row.textContent.trim() === label);
    expect(option).toBeTruthy();
    await act(async () => option.click());
  };
  expect(trigger("country").textContent).toContain("Legacy country");
  expect(trigger("state").textContent).toContain("Legacy state");
  expect(trigger("city").textContent).toContain("Legacy city");
  expect(trigger("state").getAttribute("aria-disabled")).toBe("true");
  expect(states).not.toHaveBeenCalled();
  expect(cities).not.toHaveBeenCalled();
  await select("country", "India");
  expect(trigger("state").textContent).toContain("Select state");
  await select("state", "Maharashtra");
  await select("city", "Mumbai");
  expect(states.mock.calls[0][0]).toMatchObject({ countryId: 10, search: "" });
  expect(cities.mock.calls[0][0]).toMatchObject({ stateId: 11, search: "" });
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(save.mock.calls[0][0].address).toMatchObject({ country: "India", state: "Maharashtra", city: "Mumbai" });
  await select("country", "Japan");
  expect(trigger("state").textContent).toContain("Select state");
  expect(trigger("city").getAttribute("aria-disabled")).toBe("true");
});
