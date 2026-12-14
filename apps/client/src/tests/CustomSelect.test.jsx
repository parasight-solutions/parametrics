// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import CustomSelect from "../components/ui/CustomSelect";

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
