import { useCallback, useEffect, useRef, useState } from "react";

import { useNavigate, useParams } from "react-router-dom";
import { Controller, useForm } from "react-hook-form";
import { X } from "lucide-react";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomInput from "../../components/ui/CustomInput";
import CustomSelect from "../../components/ui/CustomSelect";
import ActionButton from "../../components/ui/ActionButton";
import CustomButton from "../../components/ui/CustomButton";
import CustomTextarea from "../../components/ui/CustomTextarea";
import CustomTimepicker from "../../components/ui/CustomTimepicker";
import LocationTimezoneGate from "../../components/LocationTimezoneGate";

import { validateWebsite } from "../../utils/formValidations";
import {
  localScheduleToUtc,
  utcScheduleToLocalInput,
  validateLocalSchedule,
} from "../../utils/postSchedule";

import { postsEndpoints } from "../../services/posts.service";

import useApi from "../../hooks/useApi";

import { useNotify } from "../../context/notification/useNotify";
import { useLocation as useLocationScope } from "../../context/location/useLocation";

const PostFormPage = () => {
  const { notify } = useNotify();

  const navigate = useNavigate();
  const { postId } = useParams();

  const { loading, callApi } = useApi();
  const { locationsLoading, locations, activeLocation, timezone } = useLocationScope();
  const [editablePostId, setEditablePostId] = useState(null);

  const savingPost = loading?.savingPost;

  const fileInputRef = useRef(null);
  const [initialSchedule, setInitialSchedule] = useState(null);
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState("");

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    control,
    watch,
    formState: { errors },
  } = useForm({
    defaultValues: {
      locationId: activeLocation,
      imageUrl: null,
      callToActionUrl: null,
      publishNow: true,
    },
    mode: "onChange",
  });

  const scheduleAt = watch("scheduleAt");
  const imageUrl = watch("imageUrl");

  const fetchPost = useCallback(() => {
    if (!postId) return;

    callApi("postLoading", () => postsEndpoints.getPost(postId), {
      onSuccess: ({ data }) => {
        const { post } = data || {};
        const postLocation = post?.location_id || post?.locationId;
        if (!activeLocation || postLocation !== activeLocation) return;
        setEditablePostId(postId);
        setInitialSchedule(post?.scheduled_at ?? null);
        reset({
          ...post,
          locationId: activeLocation,
          scheduleAt: utcScheduleToLocalInput(post?.scheduled_at, timezone),
        });
      },
    });
  }, [activeLocation, callApi, postId, reset, timezone]);

  const unchangedSchedule = (value) =>
    initialSchedule && value === utcScheduleToLocalInput(initialSchedule, timezone);

  const onSubmit = (data) => {
    if (
      !activeLocation ||
      data.locationId !== activeLocation ||
      (!timezone && (initialSchedule || data.scheduleAt)) ||
      (postId && editablePostId !== postId)
    )
      return;

    const { scheduleAt } = data;
    const keepSchedule = unchangedSchedule(scheduleAt);
    const payload = {
      ...data,
      imageFile,
      scheduled_at: undefined,
      scheduleAt: keepSchedule
        ? undefined
        : localScheduleToUtc(scheduleAt, { timezone }),
      scheduleTimezone: scheduleAt && !keepSchedule ? timezone : undefined,
      publishNow: scheduleAt ? false : true,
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
        },
      },
    );
  };

  useEffect(() => {
    if (!imageFile) {
      setImagePreview(imageUrl || "");
      return;
    }

    const objectUrl = URL.createObjectURL(imageFile);
    setImagePreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [imageFile, imageUrl]);

  useEffect(() => {
    fetchPost();
  }, [fetchPost]);

  if (!activeLocation || (postId && editablePostId !== postId)) {
    return (
      <p role="status">
        {loading?.postLoading
          ? "Loading post…"
          : "Select the post’s location before editing or publishing."}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6 text-sm">
      <PageHeader
        heading={postId ? "Edit Post" : "Add Post"}
        subHeading="Publish an update to a Business Profile location"
      />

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
                value={field.value}
                options={locations}
                onChange={field.onChange}
                loading={locationsLoading}
                disabled
              />
            )}
          />
        </FormField>

        {/* Schedule */}
        <LocationTimezoneGate>{() => <FormField
          id="scheduleAt"
          label={`Schedule time (${timezone})`}
          colSpan="col-span-2 sm:col-span-1"
          error={errors.scheduleAt?.message}
        >
          <CustomTimepicker
            id="scheduleAt"
            type="datetime-local"
            placeholder="Select Data & Time"
            {...register("scheduleAt", { validate: (value) => unchangedSchedule(value) ? true : validateLocalSchedule(value, { timezone }) })}
          />
        </FormField>}</LocationTimezoneGate>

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
                  {...register("imageUrl", {
                    ...validateWebsite,
                    onChange: (event) => {
                      const clearNativeFile = Boolean(
                        String(event.target.value || "").trim(),
                      );

                      if (clearNativeFile && fileInputRef.current) {
                        fileInputRef.current.value = "";
                      }

                      setImageFile(null);
                    },
                  })}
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
                  setImageFile(file);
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

                  setImageFile(null);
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
          disabled={Boolean(initialSchedule && !timezone)}
        />
      </form>
    </div>
  );
};

export default function LocationPostFormPage() {
  const { activeLocation } = useLocationScope();
  return <PostFormPage key={activeLocation} />;
}
