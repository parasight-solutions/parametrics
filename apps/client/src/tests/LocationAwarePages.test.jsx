// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LocationContext } from "../context/location/useLocation";
import { NotificationContext } from "../context/notification/useNotify";
import PrivateLayout from "../layout/PrivateLayout";
import Dashboard from "../pages/private/Dashboard";
import Reports from "../pages/private/Reports";
import { integrationsEndpoints } from "../services/integrations.service";
import { reportsEndpoints } from "../services/reports.service";
import { exportToCSV } from "../utils/exportData";

vi.mock("../components/Header", () => ({ default: () => <header>Site header</header> }));
vi.mock("../components/SideBar", async () => {
  const { Link } = await import("react-router-dom");
  return { default: () => <nav><Link to="/integrations">Integrations</Link><Link to="/ai-profile">AI Profile</Link></nav> };
});
vi.mock("../components/ResponsiveMenuModal", () => ({ default: ({ sideModal }) => sideModal }));
vi.mock("../components/dashboard/MetricGraph", () => ({ default: ({ metrics }) => <p>{metrics.metric}</p> }));
vi.mock("../components/dashboard/MetricGraphSkeleton", () => ({ default: () => null }));
vi.mock("antd", () => ({ Empty: () => null, Popover: ({ children, content }) => <>{children}{content}</> }));
vi.mock("../utils/exportData", () => ({
  exportToCSV: vi.fn(),
  exportToPDF: vi.fn(),
  exportToImage: vi.fn(),
  formatDashboardCSV: ({ metrics }) => metrics,
}));

const configured = { scopeLoaded: true, activeLocation: "a", timezone: "Asia/Kolkata" };
let container;
let root;

async function show(path, scope) {
  await act(async () => root.render(
    <LocationContext.Provider value={scope}>
      <NotificationContext.Provider value={{ notify: {} }}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<PrivateLayout />}>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/reports" element={<Reports />} />
              <Route path="/integrations" element={<h1>Integrations content</h1>} />
              <Route path="/ai-profile" element={<h1>AI Profile content</h1>} />
              <Route path="/account/profile" element={<h1>Account content</h1>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </NotificationContext.Provider>
    </LocationContext.Provider>,
  ));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.setSystemTime(new Date("2026-03-08T01:00:00Z"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test.each([
  [{ scopeLoaded: true }, "status", /select a location/i],
  [{ scopeLoaded: false }, "status", /loading selected account/i],
  [{ scopeError: "Location API failed" }, "alert", /location API failed/i],
  [{ scopeLoaded: true, activeLocation: "a", timezoneLoading: true }, "status", /loading location timezone/i],
  [{ scopeLoaded: true, activeLocation: "a" }, "status", /set the location timezone/i],
  [{ scopeLoaded: true, activeLocation: "a", timezoneError: "Profile API failed" }, "alert", /profile API failed/i],
])("layout keeps the Dashboard and navigation available for %j", async (scope, role, notice) => {
  const getSeries = vi.spyOn(integrationsEndpoints, "getPerformanceSeries");
  await show("/dashboard", scope);
  expect(container.querySelector("header").textContent).toContain("Site header");
  expect(container.querySelector("nav")).not.toBeNull();
  expect(container.textContent).toContain("Google Business Profile performance");
  expect(container.querySelectorAll(`[role="${role}"]`)).toHaveLength(1);
  expect(container.querySelector(`[role="${role}"]`).textContent).toMatch(notice);
  expect(getSeries).not.toHaveBeenCalled();
  expect(container.querySelector("#endDate").disabled).toBe(true);

  const link = (name) => [...container.querySelectorAll("nav a")].find((item) => item.textContent === name);
  await act(async () => link("Integrations").click());
  expect(container.querySelector("h1").textContent).toBe("Integrations content");
  expect(container.querySelector('[role="alert"], [role="status"]')).toBeNull();
  await act(async () => link("AI Profile").click());
  expect(container.querySelector("h1").textContent).toBe("AI Profile content");
  expect(container.textContent).not.toMatch(/loading location timezone|set the location timezone|profile API failed/i);
});

test("account settings omit location warnings", async () => {
  await show("/account/profile", { scopeError: "Location API failed" });
  expect(container.querySelector("h1").textContent).toBe("Account content");
  expect(container.querySelector('[role="alert"], [role="status"]')).toBeNull();
});

test("Dashboard requests 30 calendar dates, ignores an obsolete location response, and exports the active location", async () => {
  let resolveOld;
  const metrics = [{ metric: "NEW_LOCATION" }];
  const getSeries = vi.spyOn(integrationsEndpoints, "getPerformanceSeries")
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
    .mockResolvedValueOnce({ data: { metrics } });
  await show("/dashboard", configured);
  expect(getSeries).toHaveBeenLastCalledWith({ locationId: "a", startDate: "2026-02-07", endDate: "2026-03-08" }, expect.any(AbortSignal));
  expect(container.querySelector('[role="alert"], [role="status"]')).toBeNull();
  await show("/dashboard", { ...configured, activeLocation: "b", timezone: "America/New_York" });
  expect(getSeries).toHaveBeenLastCalledWith({ locationId: "b", startDate: "2026-02-06", endDate: "2026-03-07" }, expect.any(AbortSignal));
  expect(container.querySelector("#endDate").max).toBe("2026-03-07");
  expect(getSeries.mock.calls[0][1].aborted).toBe(true);
  await act(async () => resolveOld({ data: { metrics: [{ metric: "OLD_LOCATION" }] } }));
  await vi.waitFor(() => expect(container.textContent).toContain("NEW_LOCATION"));
  expect(container.textContent).not.toContain("OLD_LOCATION");
  const csv = [...container.querySelectorAll("button")].find((button) => button.textContent.trim() === "CSV");
  await act(async () => csv.click());
  await vi.waitFor(() => expect(exportToCSV).toHaveBeenCalledWith(metrics, expect.stringContaining("2026-02-06 to 2026-03-07")));
});

test("Reports refreshes location-local defaults when timezone changes without resetting the selected view", async () => {
  const getComparison = vi.spyOn(reportsEndpoints, "getComparison").mockResolvedValue({ data: {
    firstRange: { start: "2026-02-07", end: "2026-03-08", metrics: [{ metric: "CALL_CLICKS", total: 3 }] },
  } });
  await show("/reports", { ...configured, timezone: null, timezoneLoading: true });
  expect(container.querySelector("#firstEndDate").disabled).toBe(true);
  expect(getComparison).not.toHaveBeenCalled();
  await show("/reports", configured);
  expect(getComparison).toHaveBeenLastCalledWith({ locationId: "a", firstStartDate: "2026-02-07", firstEndDate: "2026-03-08" }, expect.any(AbortSignal));
  const tableButton = [...container.querySelectorAll("button")].find((button) => button.textContent.trim() === "Table");
  await act(async () => tableButton.click());
  expect(container.querySelector("table")).not.toBeNull();
  await show("/reports", { ...configured, timezone: "America/New_York" });
  expect(container.querySelector("#firstEndDate").max).toBe("2026-03-07");
  expect(getComparison).toHaveBeenLastCalledWith({ locationId: "a", firstStartDate: "2026-02-06", firstEndDate: "2026-03-07" }, expect.any(AbortSignal));
  expect(container.querySelector("table")).not.toBeNull();
});
