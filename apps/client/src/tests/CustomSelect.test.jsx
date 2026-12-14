// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import CustomSelect from "../components/ui/CustomSelect";
import CustomMultiSelect from "../components/ui/CustomMultiSelect";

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

function typeSearch(input, value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

test("remote search debounces, renders server matches, and retains the selected native option", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onSearch = vi.fn();
  const onChange = vi.fn();
  const selected = { value: 42, label: "Saved label" };
  const result = { value: 3, label: "Server match" };
  const render = (options, query, scope = "parent") => act(async () => root.render(
    <CustomSelect aria-label="Remote location" name="location" value={42}
      onChange={onChange} onSearch={onSearch} searchScope={scope}
      searchResultQuery={query} options={options} />,
  ));
  const trigger = () => container.querySelector('[role="combobox"]');
  const search = () => document.querySelector('[aria-label="Search options"]');
  try {
    await render([selected], "");
    expect(trigger().getAttribute("aria-label")).toBe("Remote location");
    await act(async () => trigger().click());
    expect(onSearch.mock.calls).toEqual([[""]]);
    await act(async () => typeSearch(search(), "z"));
    await act(async () => vi.advanceTimersByTime(200));
    await act(async () => typeSearch(search(), "zz"));
    await act(async () => vi.advanceTimersByTime(299));
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="option"]')).toBeNull();
    await act(async () => vi.advanceTimersByTime(1));
    expect(onSearch).toHaveBeenLastCalledWith("zz");
    await render([result], "zz");
    expect(document.querySelector('[role="option"]').textContent).toContain("Server match");
    expect(trigger().textContent).toContain("Saved label");
    expect(container.querySelector("select").selectedOptions[0].textContent).toBe("Saved label");
    expect(onChange).not.toHaveBeenCalled();

    await act(async () => typeSearch(search(), ""));
    await act(async () => vi.advanceTimersByTime(300));
    expect(onSearch).toHaveBeenLastCalledWith("");
    await act(async () => typeSearch(search(), "cancel"));
    await render([], null, "next-parent");
    await act(async () => vi.advanceTimersByTime(300));
    expect(onSearch).toHaveBeenCalledTimes(3);
    expect(trigger().textContent).not.toContain("Saved label");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

test("local multi-select retains filtering, enabled arrow navigation and native form values", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onChange = vi.fn();
  const options = [{ value: "draft", label: "Draft" }, { value: "live", label: "Live" }];
  try {
    await act(async () => root.render(
      <form><CustomMultiSelect name="statuses" aria-label="Statuses" options={options}
        value={["live"]} onChange={onChange} /></form>,
    ));
    const trigger = container.querySelector('[aria-label="Statuses"]');
    await act(async () => trigger.click());
    const search = document.querySelector('[aria-label="Search options"]');
    await act(async () => typeSearch(search, "dRa"));
    const [draft] = document.querySelectorAll('[role="option"]');
    expect(draft.textContent).toContain("Draft");
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);
    await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(document.activeElement).toBe(draft);
    await act(async () => draft.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(onChange.mock.calls[0][0]).toEqual(["live", "draft"]);
    expect(new FormData(container.querySelector("form")).getAll("statuses")).toEqual(["live"]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
