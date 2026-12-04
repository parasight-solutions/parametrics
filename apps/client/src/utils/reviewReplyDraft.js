export function isCompleteSuggestedReply(value) {
  if (typeof value !== "string") return false;
  const text = value.trim();
  const ending = text.replace(/[\p{Pe}\p{Pf}"']+$/u, "");
  return (
    text.length <= 4096 &&
    /\p{L}/u.test(text) &&
    !/[`\ufffd]|^(?:[[{"#*>-]|\d+[.)]\s|(?:suggested )?reply:)/iu.test(text) &&
    !/(?:\.{2,}|…)[!?]*$/u.test(ending) &&
    /\p{Sentence_Terminal}$/u.test(ending)
  );
}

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
