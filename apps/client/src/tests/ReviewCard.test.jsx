// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ReviewCard from "../components/ReviewCard";
import { NotificationContext } from "../context/notification/useNotify";
import { reviewsEndpoints } from "../services/reviews.service";

globalThis.React = React;

function renderCard(review) {
  return renderToStaticMarkup(
    <NotificationContext.Provider value={{ notify: { msgError: vi.fn(), msgSuccess: vi.fn() } }}>
      <ReviewCard review={review} onReply={vi.fn()} />
    </NotificationContext.Provider>,
  );
}

describe("ReviewCard reply suggestions", () => {
  it("shows Suggest Reply for eligible legacy and active reviews", () => {
    expect(renderCard({ id: "legacy", reviewer: {}, starRating: 5 })).toContain("Suggest Reply");
    expect(renderCard({ id: "active", reviewer: {}, starRating: 5, provider_sync_status: "active" })).toContain("Suggest Reply");
  });

  it("does not offer suggestions for missing or unavailable reviews", () => {
    expect(renderCard({ id: "missing", reviewer: {}, starRating: 1, provider_sync_status: "missing" })).not.toContain("Suggest Reply");
    expect(renderCard({ id: "unavailable", reviewer: {}, starRating: 1, provider_sync_status: "unavailable" })).not.toContain("Suggest Reply");
  });
});

describe("ReviewCard suggestion requests", () => {
  let container;
  let root;
  let suggest;
  const notify = { msgError: vi.fn(), msgSuccess: vi.fn() };
  const button = (label) => [...container.querySelectorAll("button")]
    .find(({ textContent }) => textContent.trim() === label);
  const draft = () => container.querySelector("textarea");
  const click = (label) => act(async () => button(label).click());

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    suggest = vi.spyOn(reviewsEndpoints, "suggestReply");
    notify.msgError.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(
      <NotificationContext.Provider value={{ notify }}>
        <ReviewCard review={{ id: "review", reviewer: { displayName: "Ada" }, starRating: 5 }} onReply={vi.fn()} />
      </NotificationContext.Provider>,
    ));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("requires confirmation, prevents duplicate requests, and replaces the draft only on success", async () => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(draft(), "My draft.");
      draft().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Suggest Reply");
    expect(suggest).not.toHaveBeenCalled();
    await click("Keep Draft");
    expect(draft().value).toBe("My draft.");
    await click("Suggest Reply");
    const pending = Promise.withResolvers();
    suggest.mockReturnValueOnce(pending.promise);
    await click("Replace Draft");
    expect(button("Suggesting...").disabled).toBe(true);
    expect(button("Send Reply").disabled).toBe(true);
    await click("Suggesting...");
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(draft().value).toBe("My draft.");
    await act(async () => pending.resolve({ data: { suggestedReply: "Thanks for your kind words!" } }));
    expect(draft().value).toBe("Thanks for your kind words!");
    expect(button("Suggest Reply").disabled).toBe(false);
  });

  it("preserves the draft after an incomplete result or API failure and lets users retry", async () => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(draft(), "My draft.");
      draft().dispatchEvent(new Event("input", { bubbles: true }));
    });
    suggest
      .mockResolvedValueOnce({ data: { suggestedReply: "Thank you for" } })
      .mockRejectedValueOnce({
        statusCode: 504, message: "The reply suggestion timed out.",
        errors: [{ code: "review_ai_timeout", message: "Try generating another suggestion." }],
      });
    await click("Suggest Reply");
    await click("Replace Draft");
    expect(draft().value).toBe("My draft.");
    expect(notify.msgError).toHaveBeenCalledWith(expect.stringContaining("incomplete"));
    expect(button("Suggest Reply").disabled).toBe(false);
    await click("Suggest Reply");
    await click("Replace Draft");
    expect(draft().value).toBe("My draft.");
    expect(notify.msgError).toHaveBeenLastCalledWith("The reply suggestion timed out.");
    expect(button("Suggest Reply").disabled).toBe(false);
  });
});
