import { describe, expect, it } from "vitest";

import { applySuggestedReply, canSuggestReply } from "../utils/reviewReplyDraft";

describe("review reply suggestion draft behavior", () => {
  it("allows eligible legacy and active reviews but blocks unavailable reviews", () => {
    expect(canSuggestReply({ provider_sync_status: "active" })).toBe(true);
    expect(canSuggestReply({})).toBe(true);
    expect(canSuggestReply({ provider_sync_status: "missing" })).toBe(false);
    expect(canSuggestReply({ provider_sync_status: "unavailable" })).toBe(false);
  });

  it("populates an empty or unchanged draft and requires confirmation for user-written text", () => {
    expect(applySuggestedReply({ originalReply: "", draftReply: "", suggestion: "Suggested" })).toEqual({ draftReply: "Suggested", needsConfirmation: false });
    expect(applySuggestedReply({ originalReply: "Published", draftReply: "Published", suggestion: "Suggested" })).toEqual({ draftReply: "Suggested", needsConfirmation: false });
    expect(applySuggestedReply({ originalReply: "", draftReply: "My draft", suggestion: "Suggested" })).toEqual({ draftReply: "My draft", needsConfirmation: true });
    expect(applySuggestedReply({ originalReply: "", draftReply: "My draft", suggestion: "Suggested", confirmed: true })).toEqual({ draftReply: "Suggested", needsConfirmation: false });
  });

  it("never clears an existing draft for an invalid suggestion", () => {
    expect(applySuggestedReply({ originalReply: "", draftReply: "My draft", suggestion: " " })).toEqual({ draftReply: "My draft", needsConfirmation: false });
  });
});
