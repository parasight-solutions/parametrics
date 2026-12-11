// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import Posts from "../pages/private/Posts";
import Reviews from "../pages/private/Reviews";
import { LocationContext } from "../context/location/useLocation";
import { NotificationContext } from "../context/notification/useNotify";
import { postsEndpoints } from "../services/posts.service";
import { reviewsEndpoints } from "../services/reviews.service";

vi.mock("../components/ReviewCard", () => ({
  default: ({ review }) => <p>{review.comment}</p>,
}));

let root;
let container;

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

test.each([
  [Posts, postsEndpoints, "getPosts", "posts", "summary"],
  [Reviews, reviewsEndpoints, "getReviews", "reviews", "comment"],
])("%p keeps each location's rows and pagination together", async (Page, endpoints, method, rowsKey, field) => {
  const response = (id, totalPages) => ({
    data: {
      [rowsKey]: [{ id, [field]: id, status: "draft" }],
      pagination: { totalPages },
      lastSyncedAt: "2026-12-05T09:00:00Z",
    },
  });
  const stale = Promise.withResolvers();
  const next = Promise.withResolvers();
  const list = vi.spyOn(endpoints, method)
    .mockResolvedValueOnce(response("First location row", 2))
    .mockReturnValueOnce(stale.promise)
    .mockReturnValueOnce(next.promise);

  const render = (activeLocation) => act(async () => root.render(
    <MemoryRouter>
      <LocationContext.Provider value={{ activeLocation, timezone: "UTC" }}>
        <NotificationContext.Provider value={{ notify: {} }}>
          <Page />
        </NotificationContext.Provider>
      </LocationContext.Provider>
    </MemoryRouter>,
  ));
  const pageTwo = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "2");

  await render("first");
  expect(container.textContent).toContain("First location row");
  expect(container.textContent).toContain("Dec, 2026");
  await act(async () => pageTwo().click());
  expect(list.mock.lastCall[0]).toMatchObject({ locationId: "first", page: 2 });
  expect(container.textContent).toContain("First location row");
  const previousSignal = list.mock.lastCall[1];

  await render("second");
  expect(previousSignal.aborted).toBe(true);
  expect(container.textContent).not.toContain("First location row");
  if (rowsKey === "reviews") {
    const loading = container.querySelector('[role="status"]');
    expect(loading.textContent).toContain("Loading reviews");
    expect(loading.querySelectorAll(':scope > [aria-hidden="true"]')).toHaveLength(5);
  }
  await act(async () => next.resolve(response("Second location row", 1)));
  await act(async () => stale.resolve(response("Stale row", 4)));
  expect(container.textContent).toContain("Second location row");
  expect(container.textContent).not.toContain("Loading reviews");
  expect(container.textContent).not.toContain("Stale row");
  expect(pageTwo()).toBeUndefined();
});

test("post deletion requires confirmation, allows a retry, and refreshes after success", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const notify = { msgSuccess: vi.fn(), msgError: vi.fn() };
  const list = vi.spyOn(postsEndpoints, "getPosts")
    .mockResolvedValueOnce({ data: { posts: [
      { id: "published-post", summary: "Published update", status: "published" },
      { id: "publishing-post", summary: "Publishing update", status: "publishing" },
    ] } })
    .mockResolvedValue({ data: { posts: [] } });
  const pending = Promise.withResolvers();
  const remove = vi.spyOn(postsEndpoints, "deletePost")
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(undefined);

  await act(async () => root.render(
    <MemoryRouter>
      <LocationContext.Provider value={{ activeLocation: "first" }}>
        <NotificationContext.Provider value={{ notify }}>
          <Posts />
        </NotificationContext.Provider>
      </LocationContext.Provider>
    </MemoryRouter>,
  ));

  const dialog = container.querySelector("dialog");
  const trigger = container.querySelector('button[title="Delete"]');
  const dialogButton = (label) => [...dialog.querySelectorAll("button")]
    .find((button) => button.textContent === label);
  const click = (element) => act(async () => element.click());
  expect(container.querySelector('button[title="Cannot delete while publishing"]').disabled).toBe(true);
  await click(trigger);
  expect(dialog.open).toBe(true);
  expect(dialog.textContent).toContain("Published update");
  await click(dialogButton("Cancel"));
  expect(dialog.open).toBe(false);
  expect(remove).not.toHaveBeenCalled();

  await click(trigger);
  await click(dialogButton("Delete post"));
  expect(remove).toHaveBeenCalledExactlyOnceWith("published-post");
  expect(dialogButton("Cancel").disabled).toBe(true);
  expect(dialogButton("Delete post").disabled).toBe(true);
  await click(dialogButton("Delete post"));
  expect(remove).toHaveBeenCalledOnce();

  await act(async () => pending.reject({ statusCode: 409, message: "Google is still processing this post." }));
  expect(dialog.open).toBe(true);
  expect(notify.msgError).toHaveBeenCalledWith("Google is still processing this post.");
  expect(dialog.querySelector("[role=alert]").textContent).toBe("Google is still processing this post.");
  await click(dialogButton("Delete post"));
  expect(remove).toHaveBeenCalledTimes(2);
  expect(dialog.open).toBe(false);
  expect(list).toHaveBeenCalledTimes(2);
  expect(notify.msgSuccess).toHaveBeenCalledWith("Post deleted!");
});

test.each([
  ["Asia/Kolkata", "12:30 PM", "12:29 PM"],
  ["UTC", "07:00 AM", "06:59 AM"],
  ["America/New_York", "03:00 AM", "01:59 AM"],
])("Posted At in %s distinguishes the acknowledgement from Google creation after sync", async (timezone, confirmation, creation) => {
  const published_at = "2026-03-08T07:00:00.000Z";
  const provider_created_at = "2026-03-08T06:59:00.000Z";
  const imported = { id: "imported", summary: "Imported", status: "published", published_at: "invalid" };
  const rows = [
    { id: "local", summary: "Local", status: "published", published_at, provider_created_at },
    imported,
    { id: "queued", summary: "Queued", status: "queued", published_at },
    { id: "invalid", summary: "Bad dates", status: "published",
      provider_created_at: "2026-02-30T00:00:00Z", scheduled_at: published_at },
  ];
  const list = vi.spyOn(postsEndpoints, "getPosts")
    .mockResolvedValueOnce({ data: { posts: rows } })
    .mockResolvedValueOnce({ data: { posts: [rows[0], { ...imported, provider_created_at }, ...rows.slice(2)] } });
  const sync = vi.spyOn(postsEndpoints, "syncPosts").mockResolvedValue({ data: { summary: { updated: 1 } } });
  await act(async () => root.render(
    <MemoryRouter>
      <LocationContext.Provider value={{ activeLocation: "first", timezone, setDisbledLocationUpdate: vi.fn() }}>
        <NotificationContext.Provider value={{ notify: { msgSuccess: vi.fn() } }}>
          <Posts />
        </NotificationContext.Provider>
      </LocationContext.Provider>
    </MemoryRouter>,
  ));

  const headings = [...container.querySelectorAll("th")].map((th) => th.textContent);
  const postedAtIndex = headings.indexOf("Posted At");
  const postedAt = () => [...container.querySelectorAll("tbody tr")].map((row) => row.cells[postedAtIndex].textContent);
  expect(headings.map((heading) => heading.replace(/\s+/g, ""))).toContain(`Scheduled(${timezone})`);
  expect(headings).not.toContain("Views");
  expect(postedAt()).toEqual([`08 Mar, 2026, ${confirmation}`, "—", "—", "—"]);

  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Sync Posts").click());
  expect(sync).toHaveBeenCalledExactlyOnceWith({ locationId: "first" });
  expect(list).toHaveBeenCalledTimes(2);
  expect(postedAt()).toEqual([`08 Mar, 2026, ${confirmation}`, `08 Mar, 2026, ${creation}`, "—", "—"]);
});

test("the Google post button hides provider references and requires a public URL", async () => {
  const providerName = "accounts/123/locations/456/localPosts/789";
  const publicUrl = "https://posts.gle/example";
  vi.spyOn(postsEndpoints, "getPosts").mockResolvedValue({ data: { posts: [
    { id: "linked", summary: "Linked", status: "published", provider_post_name: providerName, provider_post_url: publicUrl },
    { id: "unlinked", summary: "Unlinked", status: "published", provider_post_name: `${providerName}-2` },
  ] } });
  const open = vi.spyOn(window, "open").mockImplementation(() => {});

  await act(async () => root.render(
    <MemoryRouter>
      <LocationContext.Provider value={{ activeLocation: "first" }}>
        <NotificationContext.Provider value={{ notify: {} }}>
          <Posts />
        </NotificationContext.Provider>
      </LocationContext.Provider>
    </MemoryRouter>,
  ));

  const [linked, unlinked] = [...container.querySelectorAll("button")]
    .filter((button) => button.textContent.trim() === "Open on Google");
  expect(container.textContent).not.toContain(providerName);
  expect(container.textContent).not.toContain(publicUrl);
  expect(unlinked.disabled).toBe(true);
  await act(async () => linked.click());
  expect(open).toHaveBeenCalledExactlyOnceWith(publicUrl, "_blank", "noopener,noreferrer");
});
