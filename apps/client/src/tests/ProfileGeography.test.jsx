// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext } from "../context/auth/useAuth";
import { NotificationContext } from "../context/notification/useNotify";
import useStates from "../hooks/useStates";
import UserProfile from "../pages/private/UserProfile";
import { commonEndpoints } from "../services/common.service";
import { userEndpoints } from "../services/user.service";

vi.mock("../components/UploadUserImage", () => ({ default: () => null }));

let container;
let root;
const list = (resource, rows) => ({ data: { [resource]: rows } });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "log").mockImplementation(() => {});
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

test("lookup requests keep their parent scope and only the latest result can stop loading", async () => {
  let lookup;
  function States({ country }) {
    lookup = useStates(country);
    return null;
  }
  const render = (country) => act(async () => root.render(<States country={country} />));
  const earlier = Promise.withResolvers();
  const oldParent = Promise.withResolvers();
  const latest = Promise.withResolvers();
  const load = vi.spyOn(commonEndpoints, "getStates")
    .mockReturnValueOnce(earlier.promise).mockReturnValueOnce(oldParent.promise).mockReturnValueOnce(latest.promise);
  await render(undefined);
  await act(async () => { void lookup.fetchStates(); });
  expect(load).not.toHaveBeenCalled();
  await render(101);
  await act(async () => { void lookup.fetchStates(); });
  await act(async () => { void lookup.fetchStates({ search: "ma" }); });
  expect(load.mock.calls[0][1].aborted).toBe(true);
  await render(202);
  expect(load.mock.calls[1][1].aborted).toBe(true);
  expect(lookup.states).toEqual([]);
  await act(async () => { void lookup.fetchStates(); });
  await act(async () => {
    earlier.resolve(list("states", [{ id: 4, name: "Old result" }]));
    oldParent.reject(new Error("Old error"));
  });
  expect(lookup.statesLoading).toBe(true);
  expect(lookup.error).toBeUndefined();
  await act(async () => latest.resolve(list("states", [{ id: 401, name: "Tokyo" }])));
  expect(lookup.states).toEqual([{ value: 401, label: "Tokyo" }]);
  expect(lookup.statesLoading).toBe(false);
  await act(async () => { void lookup.fetchStates(); });
  expect(load).toHaveBeenCalledTimes(3);
  expect(load.mock.lastCall[0]).toEqual({ countryId: 202, search: "", page: 1, perPage: 100 });
});

test("profile preserves API-selected options and unresolved text, and submits nullable geography IDs", async () => {
  const selected = {
    country: { value: 101, label: "India" },
    state: { value: 4008, label: "Maharashtra" },
    city: null,
  };
  let user = {
    id: "user-a", first_name: "Ada", last_name: "Lovelace", mobile_no: "+919876543210",
    address: { country_id: 101, country: "India", state_id: 4008, state: "Maharashtra", city: "Legacy city" },
    addressOptions: selected,
  };
  const get = vi.spyOn(userEndpoints, "getCurrentUser").mockImplementation(async () => ({ data: { user } }));
  const save = vi.spyOn(userEndpoints, "updateUser").mockImplementation(async ({ address }) => {
    user = { ...user, address: { ...user.address }, addressOptions: { ...user.addressOptions } };
    for (const name of ["country", "state", "city"]) {
      const key = `${name}_id`;
      if (address[key] === null) {
        user.address[key] = null;
        user.address[name] = null;
        user.addressOptions[name] = null;
      } else if (address[key] === 133024) {
        user.address.city_id = 133024;
        user.address.city = "Mumbai";
        user.addressOptions.city = { value: 133024, label: "Mumbai" };
      }
    }
    return { data: { user } };
  });
  const countryList = vi.spyOn(commonEndpoints, "getCountries").mockResolvedValue(list("countries", [{ id: 202, name: "Japan" }]));
  const stateList = vi.spyOn(commonEndpoints, "getStates").mockResolvedValue(list("states", []));
  const cityList = vi.spyOn(commonEndpoints, "getCities").mockResolvedValue(list("cities", [{ id: 133024, name: "Mumbai" }]));
  const updateUser = vi.fn();
  const notify = { msgSuccess: vi.fn(), msgError: vi.fn() };
  const render = () => act(async () => root.render(
    <AuthContext.Provider value={{ user, updateUser }}>
      <NotificationContext.Provider value={{ notify }}><UserProfile /></NotificationContext.Provider>
    </AuthContext.Provider>,
  ));
  const trigger = (name) => container.querySelector(`[aria-label="Location ${name}"]`);
  const open = (name) => act(async () => trigger(name).click());
  const clickOption = async (label) => {
    const option = [...document.querySelectorAll('[role="option"], [role="listbox"] button')]
      .find((node) => node.firstChild.textContent.trim() === label);
    expect(option).toBeTruthy();
    await act(async () => option.click());
  };
  const submit = () => act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

  await render();
  for (const [name, label] of Object.entries({ country: "India", state: "Maharashtra", city: "Legacy city" })) {
    expect(trigger(name).textContent).toContain(label);
  }
  expect(countryList).not.toHaveBeenCalled();
  expect(stateList).not.toHaveBeenCalled();
  expect(cityList).not.toHaveBeenCalled();

  const editMobile = (value) => act(async () => {
    const input = container.querySelector("#mobile");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await editMobile("invalid");
  await submit();
  expect(save).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Enter a valid mobile number.");
  await editMobile("");
  await submit();
  expect(save.mock.calls[0][0].mobile_no).toBe("");
  expect(save.mock.calls[0][0].address).toMatchObject({ country_id: 101, state_id: 4008 });
  expect(save.mock.calls[0][0].address).not.toHaveProperty("city_id");
  expect(save.mock.calls[0][0].address).not.toHaveProperty("city");
  expect(trigger("city").textContent).toContain("Legacy city");

  await open("city");
  expect(cityList.mock.lastCall[0].stateId).toBe(4008);
  await clickOption("Mumbai");
  await submit();
  expect(save.mock.calls[1][0].address.city_id).toBe(133024);
  await act(async () => root.render(null));
  await render();
  expect(get).toHaveBeenCalledTimes(2);
  expect(trigger("city").textContent).toContain("Mumbai");

  await open("city");
  await clickOption("Mumbai");
  expect(trigger("city").textContent).toContain("Select city");
  expect(trigger("state").textContent).toContain("Maharashtra");
  await open("state");
  expect(stateList.mock.lastCall[0].countryId).toBe(101);
  await clickOption("Clear selection");
  expect(trigger("city").getAttribute("aria-disabled")).toBe("true");
  await open("country");
  expect(trigger("country").textContent).toContain("India");
  await clickOption("Clear selection");
  await submit();
  expect(save.mock.calls[2][0].address).toMatchObject({ country_id: null, state_id: null, city_id: null });
  expect(trigger("state").getAttribute("aria-disabled")).toBe("true");
  expect(trigger("country").textContent).toContain("Select country");
});
