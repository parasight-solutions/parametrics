import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import ReviewCard from "./ReviewCard";
import { NotificationContext } from "../context/notification/useNotify";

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
