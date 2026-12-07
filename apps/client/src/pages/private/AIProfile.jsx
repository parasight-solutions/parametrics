import { useEffect } from "react";

import { Controller, useForm } from "react-hook-form";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";
import CustomSelect from "../../components/ui/CustomSelect";
import CustomTextarea from "../../components/ui/CustomTextarea";

import { validateWebsite } from "../../utils/formValidations";

import { recurrenceEndpoints } from "../../services/recurrence.service";

import useApi from "../../hooks/useApi";

import { useLocation } from "../../context/location/useLocation";
import { useNotify } from "../../context/notification/useNotify";

import { TIMEZONE_OPTIONS } from "../../constant";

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
  const { notify } = useNotify();
  const { activeLocation } = useLocation();

  const { loading, callApi } = useApi();
  const {
    register,
    control,
    reset,
    handleSubmit,
    formState: { errors },
  } = useForm({ mode: "onChange" });

  const locked =
    loading?.loadingProfile || loading?.savingProfile || !activeLocation;

  const saveProfile = (profile) => {
    if (!activeLocation) return;

    return callApi(
      "savingProfile",
      () =>
        recurrenceEndpoints.saveProfile(
          { locationId: activeLocation },
          profile,
        ),
      {
        onSuccess: ({ data }) => {
          notify.msgSuccess(data?.message || "Location AI profile saved.");
        },
        onError: (error) => {
          notify.msgError(error?.message || "Unable to save the AI profile.");
        },
      },
    );
  };

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    callApi(
      "loadingProfile",
      () =>
        recurrenceEndpoints.getProfile({ locationId: activeLocation }, signal),

      {
        loading: false,
        onSuccess: ({ data }) => {
          if (signal.aborted) return;

          const profile = data.profile || {};

          reset({
            name: profile.name || "",
            website: profile.website || "",
            industry: profile.industry || "",
            description: profile.description || "",
            timezone: profile.timezone || "Asia/Kolkata",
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
        className="p-6 grid grid-cols-2 gap-5 border border-gray-300 rounded-xl"
        onSubmit={handleSubmit(saveProfile)}
      >
        {/* Business name */}
        <FormField
          id="name"
          label="Business name"
          colSpan="col-span-2 lg:col-span-1"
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
          colSpan="col-span-2 lg:col-span-1"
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
          colSpan="col-span-2 lg:col-span-1"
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
          label="Timezone"
          colSpan="col-span-2 lg:col-span-1"
        >
          <Controller
            name="timezone"
            control={control}
            rules={{ required: "Location is required!" }}
            render={({ field }) => (
              <CustomSelect
                id="timezone"
                placeholder="Select"
                value={field.value}
                options={TIMEZONE_OPTIONS}
                onChange={field.onChange}
                disabled={!activeLocation}
              />
            )}
          />
        </FormField>

        {/* Language */}
        <FormField
          id="language"
          label="Language"
          colSpan="col-span-2 lg:col-span-1"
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
          colSpan="col-span-2 lg:col-span-1"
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
          colSpan="col-span-2 lg:col-span-1"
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
    </div>
  );
};

export default AIProfile;
