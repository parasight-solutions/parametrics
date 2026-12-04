import { describe, expect, it, vi } from "vitest";

import api from "../services/api.service";
import { reviewsEndpoints } from "../services/reviews.service";

describe("reviewsEndpoints.suggestReply", () => {
  it("posts only the selected tone to the review suggestion endpoint", async () => {
    const spy = vi.spyOn(api, "post").mockResolvedValue({ data: { suggestedReply: "Thanks" } });
    await reviewsEndpoints.suggestReply("review-1", { tone: "friendly" });
    expect(spy).toHaveBeenCalledWith("reviews/review-1/suggest-reply", { tone: "friendly" });
    spy.mockRestore();
  });
});
