import { useEffect, useState } from "react";

import dayjs from "dayjs";
import { Controller, useForm, useWatch } from "react-hook-form";

import RecurringPosts from "../../components/recurrence_lab/RecurringPosts";
import UpcomingSchedule from "../../components/recurrence_lab/UpcomingSchedule";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomInput from "../../components/ui/CustomInput";
import CustomSelect from "../../components/ui/CustomSelect";
import CustomButton from "../../components/ui/CustomButton";
import CustomCheckbox from "../../components/ui/CustomCheckbox";
import CustomTextarea from "../../components/ui/CustomTextarea";
import CustomDatepicker from "../../components/ui/CustomDatepicker";
import CustomTimepicker from "../../components/ui/CustomTimepicker";

import {
  buildRecurrenceRulePayload,
  recurrenceEndpoints,
} from "../../services/recurrence.service";

import useApi from "../../hooks/useApi";

import { useLocation } from "../../context/location/useLocation";
import { useNotify } from "../../context/notification/useNotify";

import { TIMEZONE_OPTIONS } from "../../constant";
import { parseCalendarDate } from "../../utils/dateAndTime";

const defaultRule = {
  enabled: false,
  mode: "manual",
  frequency: "weekly",
  count: 1,
  timezone: "Asia/Kolkata",
  windowStart: "10:00",
  windowEnd: "18:00",
  startDate: "",
  endDate: "",
  summary: "",
  ai_image_enabled: false,
};

const MODE_OPTIONS = [
  { value: "manual", label: "Manual" },
  { value: "auto", label: "Automatic" },
];

const FREQUENCY_NAMES = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

const periodNames = {
  daily: "day",
  weekly: "week",
  monthly: "month",
  yearly: "year",
};

function showTime(value) {
  return dayjs.utc(value, "HH:mm", true).format("h:mm A");
}

const RecurranceLab = () => {
  const { notify } = useNotify();
  const { activeLocation } = useLocation();

  const { loading, callApi } = useApi();
  const [savedRule, setSavedRule] = useState(null);
  const [scheduleRefreshKey, setScheduleRefreshKey] = useState(0);
  const [message, setMessage] = useState("");

  const {
    register,
    reset,
    handleSubmit,
    control,
    getValues,
    formState: { errors, isDirty },
  } = useForm({ mode: "onChange", defaultValues: defaultRule });

  const draft = useWatch({ control, defaultValue: defaultRule });
  const period = periodNames[draft.frequency];
  const start = parseCalendarDate(draft.startDate);
  const end = parseCalendarDate(draft.endDate);

  useEffect(() => {
    if (!activeLocation) return;
    const controller = new AbortController();
    const { signal } = controller;

    callApi(
      "loadingRecurrence",
      () => recurrenceEndpoints.getRule({ locationId: activeLocation }, signal),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (signal.aborted) return;

          const rule = data.rule || {};

          reset({
            enabled: rule.enabled ?? defaultRule.enabled,
            ai_image_enabled:
              rule.ai_image_enabled ?? defaultRule.ai_image_enabled,
            mode: rule.mode ?? defaultRule.mode,
            frequency: rule.frequency ?? defaultRule.frequency,
            count: rule.count ?? defaultRule.count,
            timezone: rule.timezone || defaultRule.timezone,
            windowStart: rule.window_start || defaultRule.windowStart,
            windowEnd: rule.window_end || defaultRule.windowEnd,
            startDate: rule.start_date || "",
            endDate: rule.end_date || "",
            summary: rule.template_summary || "",
          });

          setSavedRule(rule);
        },
        onError: (error) => {
          if (!signal.aborted)
            setMessage(error.message || "Unable to load recurrence.");
        },
      },
    );

    return () => controller.abort();
  }, [callApi, activeLocation, reset]);

  const saveRule = (rule) => {
    setMessage("");
    return callApi(
      "savingRule",
      () =>
        recurrenceEndpoints.saveRule(
          { locationId: activeLocation },
          buildRecurrenceRulePayload(rule, savedRule),
        ),
      {
        onSuccess: ({ data, message }) => {
          setSavedRule(data.rule);
          reset(rule);
          if (data.unchanged) {
            notify.msgInfo(message || "Recurrence rule is already up to date.");
            return;
          }
          setScheduleRefreshKey((current) => current + 1);
          notify.msgSuccess(message || "Recurrence rule saved.");
        },
        onError: (error) => {
          notify.msgError(error?.message || "Unable to save the rule.");
        },
      },
    );
  };

  const generateToday = () => {
    if (loading.generatingToday) return;
    setMessage("");
    return callApi(
      "generatingToday",
      () => recurrenceEndpoints.generateToday({ locationId: activeLocation }),
      {
        onSuccess: ({ data, message }) => {
          if (data?.pending || data?.failed) {
            notify.msgWarning(message || "Some posts need attention.");
          } else if (data?.queued) {
            notify.msgSuccess(message || "Posts queued for generation.");
          } else {
            notify.msgInfo(message || "No additional posts were queued.");
          }

          setScheduleRefreshKey((current) => current + 1);
        },
        onError: (error) => {
          const message = error?.message || "Unable to queue today's posts.";

          if (error?.errors?.[0]?.code === "recurrence_no_future_slots") {
            notify.msgWarning(message);
          } else {
            notify.msgError(message);
          }
        },
      },
    );
  };

  const locked = loading.savingRule || loading.generatingToday;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        heading="Recurrence Lab"
        subHeading="Plan recurring Google Business Profile posts"
      />

      {activeLocation ? (
        <div className="space-y-5 text-sm">
          {message && <p role="status">{message || "Loading recurrence…"}</p>}

          <form
            className="space-y-4 rounded-xl border border-gray-300 p-5"
            onSubmit={handleSubmit(saveRule)}
          >
            <h2 className="font-semibold">Recurrence rule</h2>

            <div className="grid grid-cols-2 gap-5">
              <FormField
                id="rule-enabled"
                label="Enable recurrence"
                colSpan="col-span-2 lg:col-span-1"
                type="checkbox"
              >
                <CustomCheckbox id="rule-enabled" {...register("enabled")} />
              </FormField>

              <FormField
                id="rule-images"
                label="Enable AI images"
                colSpan="col-span-2 lg:col-span-1"
                type="checkbox"
              >
                <CustomCheckbox
                  id="rule-images"
                  {...register("ai_image_enabled")}
                />
              </FormField>

              {/* Posting mode */}
              <FormField
                id="rule-mode"
                label="Posting mode"
                colSpan="col-span-2 lg:col-span-1"
                required
              >
                <Controller
                  name="mode"
                  control={control}
                  rules={{ required: "Posting mode is required!" }}
                  render={({ field }) => (
                    <CustomSelect
                      id="rule-mode"
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      options={MODE_OPTIONS}
                      required
                      disabled={locked}
                    />
                  )}
                />
              </FormField>

              {/* Timezone */}
              <FormField
                id="rule-timezone"
                label="Schedule timezone"
                colSpan="col-span-2 lg:col-span-1"
                required
              >
                <Controller
                  name="timezone"
                  control={control}
                  rules={{ required: "Timezone is required!" }}
                  render={({ field }) => (
                    <CustomSelect
                      id="rule-timezone"
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      options={TIMEZONE_OPTIONS}
                      required
                      disabled={locked}
                    />
                  )}
                />
              </FormField>

              {/* Start Date */}
              <FormField
                id="rule-start-date"
                label="Start date"
                colSpan="col-span-2 lg:col-span-1"
                error={errors.startDate?.message}
                required
              >
                <CustomDatepicker
                  id="rule-start-date"
                  {...register("startDate", {
                    required: "Start date is required!",
                    validate: (value) =>
                      (!value &&
                        !getValues("enabled") &&
                        !getValues("endDate")) ||
                      Boolean(parseCalendarDate(value)) ||
                      "Enter a valid start date.",
                  })}
                />
              </FormField>

              {/* End Date */}
              <FormField
                id="rule-end-date"
                label="End date"
                colSpan="col-span-2 lg:col-span-1"
                error={errors.endDate?.message}
                required
              >
                <CustomDatepicker
                  id="rule-end-date"
                  {...register("endDate", {
                    required: "End date is required!",
                    validate: (value) => {
                      if (
                        !value &&
                        !getValues("enabled") &&
                        !getValues("startDate")
                      )
                        return true;
                      const finish = parseCalendarDate(value);
                      const begin = parseCalendarDate(getValues("startDate"));
                      if (!finish) return "Enter a valid end date.";
                      if (!begin) return "Enter a valid start date.";
                      if (finish.isBefore(begin, "day"))
                        return "End date must be on or after start date.";
                      return (
                        finish.diff(begin, "day") <= 365 ||
                        "Choose an inclusive range of up to 366 days."
                      );
                    },
                  })}
                />
              </FormField>

              {/* Window Start Time */}
              <FormField
                id="rule-window-start"
                label="Window start"
                colSpan="col-span-2 lg:col-span-1"
                error={errors.windowStart?.message}
                required
              >
                <CustomTimepicker
                  id="rule-window-start"
                  {...register("windowStart", {
                    required: "Start time is required!",
                  })}
                />
              </FormField>

              {/* Window End Time */}
              <FormField
                id="rule-window-end"
                label="Window end"
                colSpan="col-span-2 lg:col-span-1"
                error={errors.windowEnd?.message}
                required
              >
                <CustomTimepicker
                  id="rule-window-end"
                  {...register("windowEnd", {
                    required: "End time is required!",
                    validate: (end) =>
                      (end && getValues("windowStart") < end) ||
                      "Select a valid time window.",
                  })}
                />
              </FormField>

              {/* Frequency */}
              <FormField
                id="rule-frequency"
                label="Frequency"
                colSpan="col-span-2 lg:col-span-1"
                required
              >
                <Controller
                  name="frequency"
                  control={control}
                  rules={{ required: "Frequency is required!" }}
                  render={({ field }) => (
                    <CustomSelect
                      id="rule-frequency"
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      options={FREQUENCY_NAMES}
                      required
                      disabled={locked}
                    />
                  )}
                />
              </FormField>

              {/* Count */}
              <FormField
                id="rule-count"
                label={`Posts per ${period || "period"}`}
                colSpan="col-span-2 lg:col-span-1"
                error={errors.count?.message}
                required
              >
                <CustomInput
                  id="rule-count"
                  type="number"
                  {...register("count", {
                    required: "Count is required!",
                    valueAsNumber: true,
                    validate: (count) =>
                      (Number.isInteger(count) &&
                        count >= 1 &&
                        count <=
                          (getValues("frequency") === "daily" ? 10 : 30)) ||
                      "Enter a valid post count.",
                  })}
                />
              </FormField>

              {/* Post Instruction */}
              <FormField
                id="rule-summary"
                label="Post instructions"
                colSpan="col-span-2 "
                error={errors.summary?.message}
                required
              >
                <CustomTextarea
                  id="rule-summary"
                  rows={4}
                  {...register("summary", {
                    required: "Post instruction is required!",
                    validate: (summary) =>
                      !getValues("enabled") ||
                      Boolean(summary.trim()) ||
                      "Enter post instructions before enabling recurrence.",
                  })}
                />
              </FormField>
            </div>

            <div className="space-y-1 rounded-lg bg-gray-100 p-3 text-gray-700">
              {start &&
                end &&
                !end.isBefore(start, "day") &&
                draft.windowStart &&
                draft.windowStart < draft.windowEnd &&
                Number(draft.count) > 0 && (
                  <p>
                    <span className="font-medium">
                      {isDirty ? "Unsaved schedule:" : "Saved configuration:"}
                    </span>{" "}
                    Schedule {draft.count}{" "}
                    {Number(draft.count) === 1 ? "post" : "posts"} per {period},
                    between {showTime(draft.windowStart)} and{" "}
                    {showTime(draft.windowEnd)}, from{" "}
                    {start.format("D MMMM YYYY")} to {end.format("D MMMM YYYY")}{" "}
                    ({draft.timezone}).
                  </p>
                )}

              <p>
                {draft.mode === "auto"
                  ? "Posts will be generated automatically before their scheduled time and published on Google when due."
                  : "Posts will be generated automatically before their planned time and saved as drafts for your approval."}
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <CustomButton
                type="submit"
                name="Save rule"
                loading={loading.savingRule}
                disabled={locked || !savedRule}
              />

              <CustomButton
                type="button"
                name="Generate Today's Posts"
                variant="purple_white"
                loading={loading.generatingToday}
                disabled={
                  locked ||
                  !savedRule?.enabled ||
                  !savedRule.start_date ||
                  !savedRule.end_date
                }
                onClick={generateToday}
              />
            </div>
          </form>

          <UpcomingSchedule
            locationId={activeLocation}
            refreshKey={scheduleRefreshKey}
          />

          <RecurringPosts
            locationId={activeLocation}
            refreshKey={scheduleRefreshKey}
          />
        </div>
      ) : (
        <p role="status">Select a location to manage recurrence.</p>
      )}
    </div>
  );
};

export default RecurranceLab;
