// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import Reports from "../pages/private/Reports";
import { LocationContext } from "../context/location/useLocation";
import { NotificationContext } from "../context/notification/useNotify";
import api from "../services/api.service";

vi.mock("../../services/api.service", () => ({ default: { get: vi.fn() } }));
vi.mock("../../components/ui/CustomSelect", () => ({
  default: ({ id, value, onChange, options }) => (
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>{option.label}</option>
      ))}
    </select>
  ),
}));

let root;
let container;
const notify = { msgError: vi.fn() };

function history(report_runs = [], total = report_runs.length, totalPages = Math.ceil(total / 5)) {
  return { data: { report_runs, pagination: { total, totalPages } } };
}

const button = (text) => [...container.querySelectorAll("button")].find((node) => node.textContent.trim() === text);
const query = () => api.get.mock.lastCall[1].params;

async function showLocation(activeLocation) {
  await act(async () => root.render(
    <MemoryRouter>
      <LocationContext.Provider value={{ activeLocation }}>
        <NotificationContext.Provider value={{ notify }}>
          <Reports />
        </NotificationContext.Provider>
      </LocationContext.Provider>
    </MemoryRouter>,
  ));
}

async function select(id, value) {
  await act(async () => {
    const element = container.querySelector(`#${id}`);
    element.value = value;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function enterDate(id, value) {
  await act(async () => {
    const element = container.querySelector(`#${id}`);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(text) {
  await act(async () => button(text).click());
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "log").mockImplementation(() => {});
  api.get.mockResolvedValue(history([], 16));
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

test("uses server pages, preserves filters, and resets page when status or size changes", async () => {
  await showLocation("one");
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("16 reports");
  await click("2");
  expect(query()).toMatchObject({ locationId: "one", page: 2, perPage: 5 });
  await select("report-status", "failed");
  expect(query()).toMatchObject({ page: 1, status: "failed" });
  await click("2");
  expect(query()).toMatchObject({ page: 2, status: "failed" });
  await select("report-page-size", "10");
  expect(query()).toMatchObject({ page: 1, perPage: 10, status: "failed" });
  expect(api.get).toHaveBeenCalledTimes(5);
});

test("applies valid dates on page one, blocks an inverted range, and resets the filters", async () => {
  await showLocation("one");
  await select("report-status", "running");
  await click("2");
  await enterDate("report-date-from", "2026-12-03");
  await enterDate("report-date-to", "2026-12-01");
  expect(button("Apply dates").disabled).toBe(true);
  expect(container.querySelector("[role=alert]").textContent).toContain("From date must be on or before To date");
  expect(api.get).toHaveBeenCalledTimes(3);
  await enterDate("report-date-to", "2026-12-31");
  await click("Apply dates");
  expect(query()).toMatchObject({ page: 1, status: "running", dateFrom: "2026-12-03", dateTo: "2026-12-31" });
  await click("2");
  expect(query()).toMatchObject({ page: 2, status: "running", dateFrom: "2026-12-03", dateTo: "2026-12-31" });
  await click("Reset filters");
  expect(query()).toMatchObject({
    page: 1, status: undefined, dateFrom: undefined, dateTo: undefined, perPage: 5,
  });
});

test("switching location clears filters and rows, aborts old requests, and ignores late responses", async () => {
  const slow = Promise.withResolvers();
  const next = Promise.withResolvers();
  api.get
    .mockResolvedValueOnce(history([{ id: "a", report_name: "Only at One" }]))
    .mockReturnValueOnce(slow.promise)
    .mockReturnValueOnce(next.promise);
  await showLocation("one");
  expect(container.textContent).toContain("Only at One");
  await select("report-status", "succeeded");
  const signal = api.get.mock.lastCall[1].signal;
  await showLocation("two");
  expect(signal.aborted).toBe(true);
  expect(container.textContent).not.toContain("Only at One");
  expect(container.querySelector('[aria-label="Loading report history"]')).toBeTruthy();
  expect(query()).toMatchObject({ locationId: "two", page: 1, status: undefined });
  await act(async () => next.resolve(history()));
  await act(async () => slow.resolve(history([{ id: "late", report_name: "Late result from One" }])));
  expect(container.textContent).not.toContain("Late result from One");
  expect(container.textContent).toContain("No reports for the selected filters.");
  expect(container.textContent).toContain("0 reports");
  await showLocation("");
  expect(api.get).toHaveBeenCalledTimes(3);
});

test("refresh loads a newly generated report with the current filters and preserves binary downloads", async () => {
  api.get.mockResolvedValue(history());
  await showLocation("one");
  await select("report-status", "succeeded");
  const run = {
    id: "new-run",
    report_name: "Generated snapshot",
    status: "succeeded",
    outputs: [
      { format: "pdf", status: "succeeded", filename: "snapshot.pdf", storage_provider: "local", storage_key: "test/snapshot.pdf" },
      { format: "xlsx", status: "failed" },
    ],
  };
  api.get.mockResolvedValueOnce(history([run]));
  await click("Refresh");
  expect(query()).toMatchObject({ locationId: "one", page: 1, status: "succeeded" });
  expect(container.textContent).toContain("Generated snapshot");
  expect(button("Download XLSX")).toBeUndefined();

  const blob = new Blob(["test pdf"], { type: "application/pdf" });
  api.get.mockResolvedValueOnce({ data: blob });
  const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:report-test");
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
    expect(this.download).toBe("snapshot.pdf");
    expect(this.href).toBe("blob:report-test");
  });
  await click("Download PDF");
  expect(api.get).toHaveBeenLastCalledWith("/reports/runs/new-run/outputs/pdf", { responseType: "blob" });
  expect(createObjectURL).toHaveBeenCalledWith(blob);
  expect(anchorClick).toHaveBeenCalledTimes(1);
});

test("isolates download loading by report card and notifies on failure", async () => {
  const output = { format: "pdf", status: "succeeded", storage_provider: "local", storage_key: "test/report.pdf" };
  const reports = [
    { id: "first", report_name: "First report", status: "succeeded", outputs: [output] },
    { id: "second", report_name: "Second report", status: "succeeded", outputs: [output] },
  ];
  const download = Promise.withResolvers();
  api.get.mockResolvedValueOnce(history(reports)).mockReturnValueOnce(download.promise);
  await showLocation("one");
  const [first, second] = [...container.querySelectorAll("button")]
    .filter(({ textContent }) => textContent.trim() === "Download PDF");

  await act(async () => first.click());
  expect(first.disabled).toBe(true);
  expect(second.disabled).toBe(false);
  expect(api.get).toHaveBeenLastCalledWith("/reports/runs/first/outputs/pdf", { responseType: "blob" });

  const logError = vi.spyOn(console, "error").mockImplementation(() => {});
  await act(async () => download.reject(new Error("Report file unavailable")));
  logError.mockRestore();
  expect(notify.msgError).toHaveBeenCalledWith("Report file unavailable");
  expect(first.disabled).toBe(false);
  expect(container.querySelector("[role=alert]")).toBeNull();
});
