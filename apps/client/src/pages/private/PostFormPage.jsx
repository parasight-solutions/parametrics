import { useEffect, useRef, useState } from "react";

import { useNavigate, useParams } from "react-router-dom";
import { Controller, useForm, useWatch } from "react-hook-form";
import { X } from "lucide-react";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomInput from "../../components/ui/CustomInput";
import CustomSelect from "../../components/ui/CustomSelect";
import ActionButton from "../../components/ui/ActionButton";
import CustomButton from "../../components/ui/CustomButton";
import CustomTextarea from "../../components/ui/CustomTextarea";
import CustomTimepicker from "../../components/ui/CustomTimepicker";

import { validateWebsite } from "../../utils/formValidations";
import {
  localScheduleToUtc,
  utcScheduleToLocalInput,
  validateLocalSchedule,
} from "../../utils/postSchedule";

import { postsEndpoints } from "../../services/posts.service";

import useApi from "../../hooks/useApi";
import useFieldErrors from "../../hooks/useFieldErrors";

import { useNotify } from "../../context/notification/useNotify";
import { useLocation } from "../../context/location/useLocation";

const PostFormPage = () => {
  const { notify } = useNotify();

  const navigate = useNavigate();
  const { postId } = useParams();

  const { loading, callApi, apiError } = useApi();
  const { locationsLoading, locations, activeLocation, timezone } =
    useLocation();
  const [editablePost, setEditablePost] = useState(null);
  const canEdit =
    !postId ||
    (editablePost?.id === postId && editablePost.locationId === activeLocation);

  const savingPost = loading?.savingPost;

  const fileInputRef = useRef(null);
  const initialSchedule = canEdit ? (editablePost?.scheduledAt ?? null) : null;
  const [imageFile, setImageFile] = useState(null);
  const [objectUrl, setObjectUrl] = useState("");

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    setError,
    clearErrors,
    control,
    formState: { errors },
  } = useForm({
    defaultValues: {
      locationId: activeLocation,
      imageUrl: null,
      callToActionUrl: null,
      publishNow: true,
      scheduleAt: null,
    },
    mode: "onChange",
  });

  const { addErrors } = useFieldErrors(setError);
  const scheduleDraft = useWatch({ control, name: "scheduleAt" });
  const imageUrl = useWatch({ control, name: "imageUrl" });
  const imagePreview = objectUrl || imageUrl;
  const imageUrlField = register("imageUrl", validateWebsite);
  const savedWallTime = utcScheduleToLocalInput(initialSchedule, timezone);
  const scheduleAt =
    timezone && scheduleDraft?.timezone === timezone
      ? scheduleDraft.value
      : savedWallTime;

  useEffect(() => {
    if (!postId || !activeLocation) return;
    const controller = new AbortController();

    callApi(
      "postLoading",
      () => postsEndpoints.getPost(postId, controller.signal),
      {
        onSuccess: ({ data }) => {
          if (controller.signal.aborted) return;

          const { post } = data || {};
          const postLocation = post?.location_id || post?.locationId;
          if (!activeLocation || postLocation !== activeLocation) return;
          setEditablePost({
            id: postId,
            locationId: activeLocation,
            scheduledAt: post?.scheduled_at ?? null,
          });
          reset({
            ...post,
            locationId: activeLocation,
            scheduleAt: null,
          });
        },
      },
    );
    return () => controller.abort();
  }, [activeLocation, callApi, postId, reset]);

  const onSubmit = (data) => {
    if (!activeLocation || !canEdit || (!timezone && initialSchedule)) return;

    const draft = data.scheduleAt;
    const selectedTime =
      timezone && draft?.timezone === timezone ? draft.value : savedWallTime;
    const keepSchedule = initialSchedule && selectedTime === savedWallTime;
    const payload = {
      ...data,
      imageFile,
      locationId: activeLocation,
      scheduled_at: undefined,
      scheduleAt: keepSchedule
        ? undefined
        : localScheduleToUtc(selectedTime, { timezone }),
      scheduleTimezone: selectedTime && !keepSchedule ? timezone : undefined,
      publishNow: !selectedTime,
    };

    callApi(
      "savingPost",
      postId
        ? () => postsEndpoints.updatePost(postId, payload)
        : () => postsEndpoints.addPost(payload),
      {
        onSuccess: () => {
          navigate(-1);
          notify.msgSuccess("Post saved!");
        },
        onError: (error) => {
          notify.msgError(error?.message || "Failed to save post!");
          addErrors(
            Array.isArray(error?.errors)
              ? {
                  ...error,
                  errors: error.errors.map((entry) =>
                    entry?.field === "imageFile"
                      ? { ...entry, field: "imageUrl" }
                      : entry,
                  ),
                }
              : error,
          );
        },
      },
    );
  };

  useEffect(() => {
    if (objectUrl) return () => URL.revokeObjectURL(objectUrl);
  }, [objectUrl]);

  const selectImage = (file) => {
    setImageFile(file);
    setObjectUrl(file ? URL.createObjectURL(file) : "");
  };

  return (
    <div className="flex flex-col gap-6 text-sm">
      <PageHeader
        heading={postId ? "Edit Post" : "Add Post"}
        subHeading="Publish an update to a Business Profile location"
      />

      {postId && activeLocation && !canEdit && (
        <p role={loading.postLoading ? "status" : "alert"}>
          {loading.postLoading
            ? "Loading post…"
            : apiError.postLoading?.message ||
              "This post is unavailable for the selected location."}
        </p>
      )}

      <form
        onSubmit={handleSubmit(onSubmit)}
        className="p-5 grid grid-cols-2 gap-5 border border-gray-300 rounded-xl"
      >
        {/* Location */}
        <FormField
          id="locationId"
          label="Location"
          colSpan="col-span-2 sm:col-span-1"
          required
          error={errors.locationId?.message}
        >
          <Controller
            name="locationId"
            control={control}
            rules={{ required: "Location is required!" }}
            render={({ field }) => (
              <CustomSelect
                id="locationId"
                placeholder="Select"
                value={activeLocation}
                options={locations}
                onChange={field.onChange}
                loading={locationsLoading}
                disabled
              />
            )}
          />
        </FormField>

        {/* Schedule */}
        <FormField
          id="scheduleAt"
          label={timezone ? `Schedule time (${timezone})` : "Schedule time"}
          colSpan="col-span-2 sm:col-span-1"
          error={errors.scheduleAt?.message}
        >
          <Controller
            name="scheduleAt"
            control={control}
            rules={{
              validate: (draft) =>
                !timezone ||
                !draft ||
                draft.timezone !== timezone ||
                (initialSchedule && draft.value === savedWallTime) ||
                validateLocalSchedule(draft.value, { timezone }),
            }}
            render={({ field }) => (
              <CustomTimepicker
                id="scheduleAt"
                type="datetime-local"
                ref={field.ref}
                name={field.name}
                value={scheduleAt}
                onChange={(event) =>
                  field.onChange({ value: event.target.value, timezone })
                }
                onBlur={field.onBlur}
                disabled={!activeLocation || !timezone || !canEdit}
                error={errors.scheduleAt?.message}
              />
            )}
          />
        </FormField>

        {/* Summary */}
        <FormField
          id="summary"
          label="Summary"
          className="col-span-2"
          required
          error={errors.summary?.message}
        >
          <CustomTextarea
            id="summary"
            rows={4}
            {...register("summary", {
              required: "Summary is required!",
            })}
          />
        </FormField>

        {/* Image URL */}
        {!postId && (
          <FormField
            id="imageUrl"
            label="Image URL or (Upload)"
            className="col-span-2 lg:col-span-1"
            error={errors.imageUrl?.message}
          >
            <div className="w-full flex item-center gap-3">
              <div className="w-full">
                <CustomInput
                  id="imageUrl"
                  placeholder="https://"
                  {...imageUrlField}
                  onChange={(event) => {
                    imageUrlField.onChange(event);
                    if (event.target.value.trim() && fileInputRef.current)
                      fileInputRef.current.value = "";
                    selectImage(null);
                  }}
                />
              </div>

              <CustomButton
                type="button"
                name="Choose File"
                variant="purple_white"
                className="w-fit"
                onClick={() => fileInputRef.current.click()}
              />

              <input
                ref={fileInputRef}
                id="imageFile"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  selectImage(file);
                  clearErrors("imageUrl");
                  setValue("imageUrl", "", { shouldValidate: true });
                }}
              />
            </div>
          </FormField>
        )}

        {/* Preview Image */}
        {!postId && imagePreview && (
          <div className="relative col-span-2 lg:col-span-1 row-span-1 lg:row-span-3 min-h-0">
            <div className="relative lg:absolute lg:inset-0 w-fit max-w-full flex items-center justify-center overflow-hidden">
              <img
                src={imagePreview}
                alt="Post preview"
                className="max-h-50 lg:max-h-full max-w-full rounded object-contain"
              />

              <ActionButton
                icon={X}
                type="button"
                variant="red"
                className="absolute top-2 right-2"
                onClick={() => {
                  if (fileInputRef.current) {
                    fileInputRef.current.value = "";
                  }

                  selectImage(null);
                  clearErrors("imageUrl");
                  setValue("imageUrl", "");
                }}
              />
            </div>
          </div>
        )}

        {/* CTA URL */}
        {!postId && (
          <FormField
            id="callToActionUrl"
            label="CTA URL"
            colSpan="col-span-2 lg:col-span-1"
            error={errors.callToActionUrl?.message}
          >
            <CustomInput
              id="callToActionUrl"
              placeholder="https://"
              {...register("callToActionUrl", validateWebsite)}
            />
          </FormField>
        )}

        <CustomButton
          className="col-span-2 justify-self-end"
          type="submit"
          name={
            scheduleAt
              ? savingPost
                ? "Scheduling..."
                : "Schedule"
              : savingPost
                ? "Posting..."
                : "Post Now"
          }
          loading={savingPost}
          disabled={
            !activeLocation || !canEdit || Boolean(initialSchedule && !timezone)
          }
        />
      </form>
    </div>
  );
};

export default PostFormPage;
