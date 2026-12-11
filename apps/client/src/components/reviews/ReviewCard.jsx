import { useRef, useState } from "react";

import { Pen, Sparkles, Star } from "lucide-react";

import Badge from "../ui/Badge";
import FormField from "../ui/FormField";
import CustomButton from "../ui/CustomButton";
import CustomTextarea from "../ui/CustomTextarea";

import ExpandableText from "./ExpandableText";

import useApi from "../../hooks/useApi";

import { reviewsEndpoints } from "../../services/reviews.service";

import { useNotify } from "../../context/notification/useNotify";

function isCompleteSuggestedReply(value) {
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

function applySuggestedReply({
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

const ReviewCard = ({ review, onReply }) => {
  const { notify } = useNotify();
  const { loading, callApi } = useApi();

  const {
    id,
    reviewer,
    comment,
    starRating,
    reviewReply,
    provider_sync_status,
  } = review || {};
  const { profilePhotoUrl, displayName } = reviewer || {};

  const ogReply = reviewReply?.comment ?? "";
  const hasReply = Boolean(ogReply.trim());

  const isUnavailable = ["unavailable", "missing"]?.includes(
    provider_sync_status,
  );

  const [draftReply, setDraftReply] = useState(null);
  const [confirmSuggestionReplace, setConfirmSuggestionReplace] =
    useState(false);
  const suggestionInFlight = useRef(false);

  const isReplying = loading?.replying;
  const isSuggesting = loading?.suggestingReply;
  const isEditing = draftReply !== null;
  const isEditable = isEditing || !hasReply;
  const reply = isEditing ? draftReply : ogReply;
  const isUnEdited = !reply.trim() || reply.trim() === ogReply.trim();

  const startEditing = () => {
    setDraftReply(ogReply);
  };

  const cancleEditing = () => {
    setDraftReply(null);
    setConfirmSuggestionReplace(false);
  };

  const handleReplyEdit = (e) => {
    setDraftReply(e.target.value);
    setConfirmSuggestionReplace(false);
  };

  const suggestReply = (confirmed = false) => {
    if (!id || isUnavailable || isReplying || suggestionInFlight.current)
      return;

    const currentDraft = draftReply ?? ogReply;
    const draftCheck = applySuggestedReply({
      originalReply: ogReply,
      draftReply: currentDraft,
      suggestion: "pending",
      confirmed,
    });

    if (draftCheck.needsConfirmation) {
      setConfirmSuggestionReplace(true);
      return;
    }

    setConfirmSuggestionReplace(false);
    suggestionInFlight.current = true;
    callApi("suggestingReply", () => reviewsEndpoints.suggestReply(id), {
      onSuccess: ({ data }) => {
        if (!isCompleteSuggestedReply(data?.suggestedReply)) {
          notify.msgError(
            "The suggestion was incomplete. Try generating another suggestion.",
          );
          return;
        }

        const next = applySuggestedReply({
          originalReply: ogReply,
          draftReply: currentDraft,
          suggestion: data?.suggestedReply,
          confirmed: true,
        });

        setDraftReply(next.draftReply);
      },
      onError: (error) => {
        notify.msgError(
          error?.message ||
            error?.errors?.[0]?.message ||
            "Unable to generate a reply suggestion right now.",
        );
      },
      atLast: () => {
        suggestionInFlight.current = false;
      },
    });
  };

  const saveReply = () => {
    if (isUnavailable || !id || isUnEdited || suggestionInFlight.current)
      return;

    callApi(
      "replying",
      () => reviewsEndpoints.replyToReview(id, { comment: reply.trim() }),
      {
        onSuccess: async (res) => {
          await onReply();
          notify.msgSuccess(res?.message || "Reply posted!");
          cancleEditing();
        },
        onError: (error) => {
          notify.msgError(error?.message || "Error posting reply!");
        },
      },
    );
  };

  return (
    <div className="p-3 flex flex-col gap-3 border border-gray-300 rounded-xl">
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-3">
          <img
            src={profilePhotoUrl}
            alt={displayName}
            className="shrink-0 size-8 rounded-full"
          />

          <div className="flex flex-col gap-0.5">
            <p className="font-medium text-base">{displayName}</p>

            <div className="flex items-center gap-1">
              {[...Array(5)].map((_, idx) => {
                const isFilled = idx + 1 <= starRating;

                return (
                  <Star
                    key={idx}
                    size={16}
                    className={
                      isFilled
                        ? "text-yellow-400 fill-yellow-400"
                        : "text-gray-300 fill-gray-300"
                    }
                  />
                );
              })}
            </div>
          </div>
        </div>

        {isUnavailable && <Badge variant="red" text={provider_sync_status} />}
      </div>

      <ExpandableText text={comment} />

      <div className="w-full border-b border-gray-300" />

      <FormField
        id={id}
        label="Reply"
        attachment={
          !isUnavailable && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => suggestReply(false)}
                className="flex items-center gap-1 text-purple-600 hover:text-purple-700 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                disabled={isReplying || isSuggesting}
              >
                <Sparkles size={14} />
                {isSuggesting ? "Suggesting..." : "Suggest Reply"}
              </button>

              {hasReply && (
                <button
                  type="button"
                  onClick={isEditing ? cancleEditing : startEditing}
                  className="flex items-center gap-1 text-green-500 hover:text-green-600 cursor-pointer"
                  disabled={isReplying || isSuggesting}
                >
                  <Pen size={14} />
                  {isEditing ? "Cancel Edit" : "Edit"}
                </button>
              )}
            </div>
          )
        }
        className="px-1"
      >
        <CustomTextarea
          id={id}
          placeholder={`Reply to (${displayName})`}
          value={reply}
          onChange={handleReplyEdit}
          disabled={!isEditable || isReplying || isSuggesting}
        />
      </FormField>

      {confirmSuggestionReplace && (
        <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-purple-50 border border-purple-200 rounded-md">
          <span>Your unsaved draft will be replaced by the suggestion.</span>
          <div className="flex items-center gap-2">
            <CustomButton
              type="button"
              name="Keep Draft"
              variant="white"
              sizeVariant="small"
              onClick={() => setConfirmSuggestionReplace(false)}
            />
            <CustomButton
              type="button"
              name="Replace Draft"
              sizeVariant="small"
              loading={isSuggesting}
              onClick={() => suggestReply(true)}
            />
          </div>
        </div>
      )}

      {!isUnavailable && (
        <CustomButton
          onClick={saveReply}
          className="self-end"
          name="Send Reply"
          loading={isReplying}
          disabled={!isEditable || isUnEdited || isSuggesting}
        />
      )}
    </div>
  );
};

export default ReviewCard;
