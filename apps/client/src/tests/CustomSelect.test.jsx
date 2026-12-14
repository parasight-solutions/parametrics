// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import CustomSelect from "../components/ui/CustomSelect";
import CustomMultiSelect from "../components/ui/CustomMultiSelect";
import { mergeSelectOptions } from "../utils/mergeSelectOptions";

test("focuses the search field on click and keyboard open", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(<CustomSelect options={[{ label: "Draft", value: "draft" }]} />);
    });
    const trigger = container.querySelector('[role="combobox"]');
    const search = () => document.querySelector('[aria-label="Search options"]');
    const press = (element, key) =>
      act(async () => {
        element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });

    await act(async () => trigger.click());
    expect(search()).toBeTruthy();
    expect(document.activeElement).toBe(search());

    await press(search(), "Escape");
    expect(search()).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await press(trigger, "ArrowDown");
    expect(search()).toBeTruthy();
    expect(document.activeElement).toBe(search());
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

function typeSearch(value) {
  const input = document.querySelector('[aria-label="Search options"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

test("remote search debounces, hides stale results and cancels a pending query on scope change", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onSearch = vi.fn();
  const selected = { value: 300, label: "Saved location" };
  const render = (key, options, loading = false) => act(async () => root.render(
    <CustomSelect key={key} aria-label="Remote location" name="location" value={300}
      options={mergeSelectOptions(selected, options)} loading={loading} onSearch={onSearch} />,
  ));
  const options = () => [...document.querySelectorAll('[role="option"]')];
  try {
    await render("a", [{ value: 1, label: "Initial result" }]);
    const trigger = container.querySelector('[aria-label="Remote location"]');
    await act(async () => trigger.click());
    await act(async () => typeSearch("x"));
    await act(async () => vi.advanceTimersByTime(200));
    await act(async () => typeSearch("zz"));
    await act(async () => vi.advanceTimersByTime(299));
    expect(options()).toHaveLength(0);
    expect(onSearch.mock.calls).toEqual([[""]]);
    await act(async () => vi.advanceTimersByTime(1));
    expect(onSearch.mock.calls).toEqual([[""], ["zz"]]);
    await render("a", [{ value: 1, label: "Initial result" }], true);
    expect(options()).toHaveLength(0);
    await render("a", [{ value: 2, label: "Server match" }]);
    expect(options().map((option) => option.firstChild.textContent)).toContain("Server match");
    expect(container.querySelector("select").selectedOptions[0].textContent).toBe("Saved location");
    await act(async () => typeSearch(""));
    await act(async () => vi.advanceTimersByTime(300));
    expect(onSearch.mock.lastCall).toEqual([""]);
    await act(async () => typeSearch("cancelled"));
    await render("b", []);
    await act(async () => vi.advanceTimersByTime(300));
    expect(onSearch).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

test.each([CustomSelect, CustomMultiSelect])("static selects filter case-insensitively", async (Select) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Select options={[
      { value: "draft", label: "Draft" }, { value: "live", label: "Live" },
    ]} />));
    await act(async () => container.querySelector('[role="combobox"]').click());
    await act(async () => typeSearch("dRa"));
    expect([...document.querySelectorAll('[role="option"]')].map((option) => option.textContent.trim())).toEqual(["Draft"]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
