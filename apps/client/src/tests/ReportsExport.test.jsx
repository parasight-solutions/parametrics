// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, test, vi } from "vitest";

import Reports from "../pages/private/Reports";
import { LocationContext } from "../context/location/useLocation";
import { NotificationContext } from "../context/notification/useNotify";
import { reportsEndpoints } from "../services/reports.service";
import {
  exportReportComparison,
  exportToCSV,
  exportToImage,
  exportToPDF,
  formatReportRange,
} from "../utils/exportData";

vi.mock("antd", () => ({
  Empty: () => null,
  Popover: ({ children, content }) => <>{children}{content}</>,
}));
vi.mock("../components/dashboard/MetricGraphSkeleton", () => ({ default: () => null }));
vi.mock("../components/dashboard/MetricGraph", () => ({ default: () => null }));
vi.mock("../services/reports.service", () => ({ reportsEndpoints: { getComparison: vi.fn() } }));
vi.mock("../utils/exportData", () => ({
  exportReportComparison: vi.fn(),
  exportToCSV: vi.fn(),
  exportToImage: vi.fn(),
  exportToPDF: vi.fn(),
  formatReportRange: vi.fn(() => [["fixture row"]]),
}));

test("Reports exports the applied results and opens the daily points for the selected range", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const location = { id: "fixture-location" };
  const firstRange = {
    start: "2020-04-03", end: "2020-04-09", days: 7,
    metrics: [
      { metric: "WEBSITE_CLICKS", total: 6, points: [{ date: "2020-04-05", value: 6 }] },
      { metric: "CALL_CLICKS", total: 8, points: [{ date: "2020-04-04", value: 0 }, { date: "2020-04-05", value: 8 }] },
    ],
  };
  const secondRange = {
    start: "2020-03-27", end: "2020-04-02", days: 7,
    metrics: [{ metric: "CALL_CLICKS", total: 3, points: [{ date: "2020-03-29", value: 3 }] }],
  };
  reportsEndpoints.getComparison
    .mockResolvedValueOnce({ data: { location, firstRange, secondRange: null } })
    .mockResolvedValueOnce({ data: { location, firstRange, secondRange } });
  const button = (text) => [...container.querySelectorAll("button")].find((item) => item.textContent.trim() === text);
  const click = (text) => act(async () => button(text).click());

  try {
    await act(async () => root.render(
      <MemoryRouter initialEntries={["/reports?firstStartDate=2020-04-03&firstEndDate=2020-04-09"]}>
        <LocationContext.Provider value={{ activeLocation: location.id, timezone: "Asia/Kolkata" }}>
          <NotificationContext.Provider value={{ notify: { msgError: vi.fn() } }}>
            <Reports />
          </NotificationContext.Provider>
        </LocationContext.Provider>
      </MemoryRouter>,
    ));
    await click("CSV");
    await vi.waitFor(() => expect(exportToCSV).toHaveBeenCalledOnce());
    expect(formatReportRange).toHaveBeenCalledWith(location, firstRange, "ParaMetrics Reports Export");
    expect(button("Excel")).toBeUndefined();

    await click("Compare");
    expect(button("CSV")).toBeDefined();
    await click("Apply Filter");
    expect(button("CSV")).toBeUndefined();
    await click("Excel");
    expect(exportReportComparison).toHaveBeenCalledWith(
      { location, firstRange, secondRange },
      "ParaMetrics Reports - 2020-04-03 to 2020-04-09 vs 2020-03-27 to 2020-04-02",
    );

    const dailyPointsButton = (label) =>
      container.querySelector(`button[aria-label="View daily points for ${label}"]`);
    expect(dailyPointsButton("Range 1")).toBeNull();
    await click("Table");
    const dialog = container.querySelector("dialog");
    const cells = (row) => [...row.cells].map((cell) => cell.textContent);

    await act(async () => dailyPointsButton("Range 1").click());
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector("h2").textContent).toBe("Range 1 daily points");
    expect(cells(dialog.querySelector("thead tr"))).toEqual(["Date", "WEBSITE_CLICKS", "CALL_CLICKS"]);
    expect([...dialog.querySelectorAll("tbody tr")].map(cells)).toEqual([
      ["2020-04-04", "", "0"],
      ["2020-04-05", "6", "8"],
    ]);
    await click("Close");
    expect(dialog.open).toBe(false);

    await act(async () => dailyPointsButton("Range 2").click());
    expect(dialog.querySelector("h2").textContent).toBe("Range 2 daily points");
    expect(cells(dialog.querySelector("tbody tr"))).toEqual(["2020-03-29", "3"]);
    await click("Close");

    await click("PNG");
    const [target, , format] = exportToImage.mock.lastCall;
    expect(format).toBe("png");
    expect(target.current.querySelectorAll("table")).toHaveLength(2);
    await click("SVG");
    expect(exportToImage.mock.lastCall[2]).toBe("svg");
    await click("PDF");
    expect(exportToPDF.mock.lastCall[0].current).toBe(target.current);

    await click("Exit comparison");
    expect(button("CSV")).toBeDefined();
    expect(button("Excel")).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
