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
