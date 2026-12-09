import { useEffect, useRef, useState } from "react";

import { Controller, useForm } from "react-hook-form";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";
import CustomSelect from "../../components/ui/CustomSelect";
import CustomTextarea from "../../components/ui/CustomTextarea";
import TimezonePicker from "../../components/ui/TimezonePicker";

import { validateWebsite } from "../../utils/formValidations";

import { recurrenceEndpoints } from "../../services/recurrence.service";

import useApi from "../../hooks/useApi";

import { useLocation } from "../../context/location/useLocation";
import { useNotify } from "../../context/notification/useNotify";


const INDUSTRIES = [
  "Digital Marketing Agency",
  "Video Production",
  "Training / Education",
  "Real Estate",
  "Salon / Beauty",
  "Clinic / Healthcare",
  "Restaurant / Cafe",
  "E-commerce",
  "Fitness / Gym",
  "Legal / Consulting",
  "Travel / Tourism",
  "Automotive",
  "Home Services",
  "Software / IT Services",
  "Other",
];

const LANGUAGE_OPTIONS = [
  { value: "en-IN", label: "English (India)" },
  { value: "en-US", label: "English (US)" },
  { value: "hi-IN", label: "Hindi" },
  { value: "mr-IN", label: "Marathi" },
  { value: "gu-IN", label: "Gujarati" },
];

const WRITING_TONE_OPTIONS = [
  { value: "professional", label: "Professional" },
  { value: "friendly", label: "Friendly" },
  { value: "conversational", label: "Conversational" },
  { value: "informative", label: "Informative" },
  { value: "empathetic", label: "Empathetic" },
  { value: "persuasive", label: "Persuasive" },
];

const AIProfile = () => {
  const { activeLocation } = useLocation();
  return <AIProfileForm key={activeLocation} />;
};

const AIProfileForm = () => {
  const { notify } = useNotify();
  const { activeLocation, refreshTimezone } = useLocation();
  const [savedTimezone, setSavedTimezone] = useState(null);
  const [pendingTimezoneChange, setPendingTimezoneChange] = useState(null);
  const timezoneDialog = useRef(null);

  const { loading, callApi } = useApi({ loadingProfile: true });
  const {
    register,
    control,
    reset,
    handleSubmit,
    formState: { errors },
  } = useForm({ mode: "onChange" });

  const locked =
    loading?.loadingProfile || loading?.savingProfile || !activeLocation;

  const saveProfile = (profile, confirmTimezoneChange = false) => {
    if (!activeLocation) return;

    return callApi(
      "savingProfile",
      () =>
        recurrenceEndpoints.saveProfile(
          { locationId: activeLocation },
          { ...profile, expectedTimezone: savedTimezone, confirmTimezoneChange },
        ),
      {
        onSuccess: ({ data }) => {
          setSavedTimezone(data.profile?.timezone ?? null);
          refreshTimezone?.();
          setPendingTimezoneChange(null);
          notify.msgSuccess(data?.message || "Location AI profile saved.");
        },
        onError: (error) => {
          if (error?.errors?.[0]?.code === "timezone_confirmation_required") {
            setPendingTimezoneChange(profile);
            return;
          }
          notify.msgError(error?.message || "Unable to save the AI profile.");
        },
      },
    );
  };

  useEffect(() => {
    const dialog = timezoneDialog.current;
    if (pendingTimezoneChange && !dialog.open) dialog.showModal();
    if (!pendingTimezoneChange && dialog.open) dialog.close();
  }, [pendingTimezoneChange]);

  useEffect(() => {
    if (!activeLocation) return;
    const controller = new AbortController();
    const { signal } = controller;

    callApi(
      "loadingProfile",
      () =>
        recurrenceEndpoints.getProfile({ locationId: activeLocation }, signal),

      {
        onSuccess: ({ data }) => {
          if (signal.aborted) return;

          const profile = data.profile || {};
          setSavedTimezone(profile.timezone ?? null);

          reset({
            name: profile.name || "",
            website: profile.website || "",
            industry: profile.industry || "",
            description: profile.description || "",
            timezone: data.timezone || "",
            language_code: profile.language_code || "",
            tone: profile.onboarding?.tone || "",
            keywords: (profile.keywords || []).join(", "),
          });
        },
        onError: (error) => {
          if (!signal.aborted)
            notify.msgError(error.message || "Unable to load recurrence.");
        },
      },
    );

    return () => controller.abort();
  }, [callApi, notify, activeLocation, reset]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        heading="AI Profile"
        subHeading="Setup your AI profile for preferred location."
      />

      <form
        className="p-5 grid grid-cols-2 gap-5 border border-gray-300 rounded-xl"
        onSubmit={handleSubmit((profile) => saveProfile(profile))}
      >
        {/* Business name */}
        <FormField
          id="name"
          label="Business name"
          colSpan="col-span-2 sm:col-span-1"
          required
          error={errors.name?.message}
        >
          <CustomInput
            id="name"
            {...register("name", {
              validate: (value) =>
                Boolean(value.trim()) || "Enter the business name.",
            })}
            disabled={!activeLocation}
          />
        </FormField>

        {/* Website */}
        <FormField
          id="website"
          label="Website"
          colSpan="col-span-2 sm:col-span-1"
          error={errors.website?.message}
        >
          <CustomInput
            id="website"
            placeholder="https://"
            {...register("website", { ...validateWebsite })}
            disabled={!activeLocation}
          />
        </FormField>

        {/* Industry */}
        <FormField
          id="industry"
          label="Industry"
          colSpan="col-span-2 sm:col-span-1"
        >
          <Controller
            name="industry"
            control={control}
            rules={{ required: "Location is required!" }}
            render={({ field }) => (
              <CustomSelect
                id="industry"
                placeholder="Select"
                value={field.value}
                options={INDUSTRIES?.map((i) => ({ value: i, label: i }))}
                onChange={field.onChange}
                disabled={!activeLocation}
              />
            )}
          />
        </FormField>

        {/* Timezone */}
        <FormField
          id="timezone"
          label="Location timezone"
          colSpan="col-span-2 sm:col-span-1"
          error={errors.timezone?.message}
        >
          <Controller
            name="timezone"
            control={control}
            rules={{ required: "Choose the location timezone." }}
            render={({ field }) => (
              <TimezonePicker
                id="timezone"
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                disabled={locked}
              />
            )}
          />
          <p className="text-xs text-gray-600">Used by scheduling, Dashboard and Reports for this location.</p>
        </FormField>

        {/* Language */}
        <FormField
          id="language"
          label="Language"
          colSpan="col-span-2 sm:col-span-1"
        >
          <Controller
            name="language_code"
            control={control}
            render={({ field }) => (
              <CustomSelect
                id="language"
                placeholder="Select"
                value={field.value}
                options={LANGUAGE_OPTIONS}
                onChange={field.onChange}
                disabled={!activeLocation}
              />
            )}
          />
        </FormField>

        {/* Writing tone */}
        <FormField
          id="tone"
          label="Writing tone"
          colSpan="col-span-2 sm:col-span-1"
        >
          <Controller
            name="tone"
            control={control}
            render={({ field }) => (
              <CustomSelect
                id="tone"
                placeholder="Select"
                value={field.value}
                options={WRITING_TONE_OPTIONS}
                onChange={field.onChange}
                disabled={!activeLocation}
              />
            )}
          />
        </FormField>

        {/* Description */}
        <FormField id="description" label="Description" colSpan="col-span-2">
          <CustomTextarea
            id="description"
            rows={4}
            {...register("description")}
            disabled={!activeLocation}
          />
        </FormField>

        {/* Keywords */}
        <FormField
          id="keywords"
          label="Keywords (comma separated)"
          colSpan="col-span-2 sm:col-span-1"
        >
          <CustomInput
            id="keywords"
            {...register("keywords")}
            disabled={!activeLocation}
          />
        </FormField>

        <CustomButton
          type="submit"
          name="Save AI profile"
          className="col-span-2 w-fit justify-self-end"
          loading={loading.savingProfile}
          disabled={locked}
        />
      </form>
      <dialog
        ref={timezoneDialog}
        aria-labelledby="timezone-change-title"
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-gray-300 bg-white p-5 backdrop:bg-black/40"
        onClose={() => setPendingTimezoneChange(null)}
      >
        <h2 id="timezone-change-title" className="text-lg font-semibold">Change the location timezone?</h2>
        <p className="mt-2 text-sm text-gray-700">
          Future recurring slots will be recalculated. If a recurring post already ran today,
          the new schedule will resume after the timezone changeover day. Already scheduled
          one-off posts will publish at their original time.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <CustomButton type="button" name="Cancel" variant="white" disabled={loading.savingProfile}
            onClick={() => timezoneDialog.current.close()} />
          <CustomButton type="button" name="Change timezone" loading={loading.savingProfile}
            disabled={!pendingTimezoneChange} onClick={() => saveProfile(pendingTimezoneChange, true)} />
        </div>
      </dialog>
    </div>
  );
};

export default AIProfile;
