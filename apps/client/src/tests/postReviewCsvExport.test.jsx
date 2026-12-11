// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation as useRouterLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LocationContext } from "../context/location/useLocation";
import { NotificationContext } from "../context/notification/useNotify";
import Posts from "../pages/private/Posts";
import Reviews from "../pages/private/Reviews";
import { postsEndpoints } from "../services/posts.service";
import { reviewsEndpoints } from "../services/reviews.service";

const cases = [
  { Page: Posts, endpoints: postsEndpoints, method: "getPosts", key: "posts", status: "published", text: "summary" },
  { Page: Reviews, endpoints: reviewsEndpoints, method: "getReviews", key: "reviews", status: "replied", text: "comment" },
];

function LocationQuery() {
  return <output>{useRouterLocation().search}</output>;
}

let root;
let container;
let download;
let createUrl;
let revokeUrl;
const notify = { msgError: vi.fn() };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notify.msgError.mockClear();
  createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:export");
  revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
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

function render(Page, entries, location = { activeLocation: "central", timezone: "Asia/Kolkata" }) {
  return act(async () => root.render(
    <MemoryRouter initialEntries={entries}>
      <LocationContext.Provider value={location}>
        <NotificationContext.Provider value={{ notify }}>
          <Page />
          <LocationQuery />
        </NotificationContext.Provider>
      </LocationContext.Provider>
    </MemoryRouter>,
  ));
}

function button(label) {
  return [...container.querySelectorAll("button")].find((element) => element.textContent === label);
}

function reply(key, rows, { page, perPage }, total = rows.length) {
  return { data: { [key]: rows, pagination: { page, perPage, total, totalPages: Math.ceil(total / perPage) } } };
}

test.each(cases)("$key exports committed URL filters across 101 rows and preserves the UI page", async ({
  Page, endpoints, method, key, status, text,
}) => {
  const rows = Array.from({ length: 101 }, (_, i) => ({ id: String(i), status, [text]: `Matching row ${i + 1}` }));
  const list = vi.spyOn(endpoints, method).mockImplementation(async (params) => {
    if (params.perPage === 5) return reply(key, [], params);
    return reply(key, rows.slice((params.page - 1) * 100, params.page * 100), params, rows.length);
  });
  await render(Page, [`/?status=${status}&keyword=committed&startDate=2026-12-01&endDate=2026-12-11&page=3`]);
  const start = container.querySelector('input[type="date"]');
  expect(start.value).toBe("2026-12-01");
  const query = container.querySelector("output").textContent;
  const search = container.querySelector('input[type="search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(search, "uncommitted");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Export CSV").click());
  expect(list.mock.calls.map(([params]) => params)).toEqual([3, 1, 2].map((page, index) => ({
    locationId: "central", keyword: "committed", status,
    startDate: "2026-12-01", endDate: "2026-12-11", page, perPage: index ? 100 : 5,
  })));
  expect(container.querySelector("output").textContent).toBe(query);
  expect(download).toHaveBeenCalledOnce();
  const csv = await createUrl.mock.calls[0][0].text();
  expect(csv.trim().split("\r\n")).toHaveLength(102);
  expect(csv).toContain("Matching row 101");
  await vi.waitFor(() => expect(revokeUrl).toHaveBeenCalledWith("blob:export"));

  await act(async () => button("Clear dates").click());
  const reset = new URLSearchParams(container.querySelector("output").textContent);
  expect(reset.has("startDate")).toBe(false);
  expect(reset.has("endDate")).toBe(false);
  expect(reset.has("page")).toBe(false);
  expect(reset.get("keyword")).toBe("committed");
  expect(list.mock.lastCall[0]).toMatchObject({ page: 1, perPage: 5 });
});

test.each(cases)("$key blocks invalid ranges and missing timezone without fetching", async ({ Page, endpoints, method }) => {
  const list = vi.spyOn(endpoints, method);
  await render(Page, ["/?startDate=2026-12-11&endDate=2026-12-01"]);
  expect(container.querySelector('[role="alert"]').textContent).toMatch(/on or before/);
  expect(button("Export CSV").disabled).toBe(true);
  expect(list).not.toHaveBeenCalled();
  await render(Page, [], { activeLocation: "central", timezone: null });
  expect(list).not.toHaveBeenCalled();
});

test.each(cases)("$key displays loading, aborts on location switch and reports failures without downloading", async ({
  Page, endpoints, method, key,
}) => {
  const pending = Promise.withResolvers();
  let exportSignal;
  const list = vi.spyOn(endpoints, method).mockImplementation((params, signal) => {
    if (params.perPage === 5) return Promise.resolve(reply(key, [], params));
    if (params.locationId === "central") {
      exportSignal = signal;
      return pending.promise;
    }
    return Promise.reject({ message: "Provider is unavailable." });
  });
  const entries = ["/"];
  await render(Page, entries);
  await act(async () => button("Export CSV").click());
  expect(button("Export CSV").disabled).toBe(true);
  expect(list.mock.calls.filter(([params]) => params.perPage === 100)).toHaveLength(1);
  await render(Page, entries, { activeLocation: "east", timezone: "UTC" });
  expect(exportSignal.aborted).toBe(true);
  await act(async () => pending.resolve(reply(key, [], { page: 1, perPage: 100 })));
  expect(createUrl).not.toHaveBeenCalled();
  expect(notify.msgError).not.toHaveBeenCalled();
  await act(async () => button("Export CSV").click());
  expect(notify.msgError).toHaveBeenCalledWith("Provider is unavailable.");
  expect(download).not.toHaveBeenCalled();
  expect(button("Export CSV").disabled).toBe(false);
});
