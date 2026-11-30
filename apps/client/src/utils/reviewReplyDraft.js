export const canSuggestReply = (review = {}) =>
  !["missing", "unavailable"].includes(review?.provider_sync_status);

export function applySuggestedReply({
  originalReply = "",
  draftReply = "",
  suggestion,
  confirmed = false,
}) {
  const currentDraft = String(draftReply ?? "");
  const generated = typeof suggestion === "string" ? suggestion.trim() : "";
  if (!generated) return { draftReply: currentDraft, needsConfirmation: false };

  const hasUnsavedDraft =
    currentDraft.trim() !== String(originalReply ?? "").trim();
  if (hasUnsavedDraft && !confirmed) {
    return { draftReply: currentDraft, needsConfirmation: true };
  }
  return { draftReply: generated, needsConfirmation: false };
}
