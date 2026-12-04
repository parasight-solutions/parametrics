import { useEffect, useState } from "react";

import { Controller, useForm } from "react-hook-form";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomInput from "../../components/ui/CustomInput";
import CustomSelect from "../../components/ui/CustomSelect";
import CustomButton from "../../components/ui/CustomButton";
import CustomCheckbox from "../../components/ui/CustomCheckbox";
import CustomTextarea from "../../components/ui/CustomTextarea";

import useApi from "../../hooks/useApi";
import {
  buildRecurrenceRulePayload,
  recurrenceEndpoints,
} from "../../services/recurrence.service";

import { useLocation } from "../../context/location/useLocation";
import { useNotify } from "../../context/notification/useNotify";

const defaultRule = {
  enabled: false,
  mode: "manual",
  frequency: "weekly",
  count: 1,
  timezone: "Asia/Kolkata",
  windowStart: "10:00",
  windowEnd: "18:00",
  summary: "",
  ai_image_enabled: false,
};

const modeOptions = [
  { value: "manual", label: "Manual" },
  { value: "auto", label: "Automatic" },
];

const frequencyOptions = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

const PLAN_WINDOW_CODES = [
  "recurrence_slots_already_planned",
  "recurrence_no_future_slots",
  "recurrence_no_slots_in_horizon",
];

function LocationRecurrence({ locationId }) {
  const { notify } = useNotify();

  const { loading, callApi } = useApi();
  const [savedRule, setSavedRule] = useState(null);
  const [posts, setPosts] = useState([]);
  const [message, setMessage] = useState("");

  const {
    register: registerProfile,
    reset: resetProfile,
    handleSubmit: handleProfileSubmit,
    formState: { errors: profileErrors },
  } = useForm();

  const {
    register,
    reset: resetRule,
    handleSubmit: handleRuleSubmit,
    control,
    getValues,
    formState: { errors: ruleErrors },
  } = useForm({ defaultValues: defaultRule });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    callApi(
      "loadingRecurrence",
      () =>
        Promise.all([
          recurrenceEndpoints.getRule(locationId, signal),
          recurrenceEndpoints.getProfile(locationId, signal),
          recurrenceEndpoints.getPosts(locationId, signal),
        ]),
      {
        loading: false,
        onSuccess: ([ruleResult, profileResult, postsResult]) => {
          if (signal.aborted) return;

          const rule = ruleResult.data.rule || {};
          const profile = profileResult.data.profile || {};
          resetRule({
            enabled: rule.enabled ?? defaultRule.enabled,
            ai_image_enabled:
              rule.ai_image_enabled ?? defaultRule.ai_image_enabled,
            mode: rule.mode ?? defaultRule.mode,
            frequency: rule.frequency ?? defaultRule.frequency,
            count: rule.count ?? defaultRule.count,
            timezone: rule.timezone || defaultRule.timezone,
            windowStart: rule.window_start || defaultRule.windowStart,
            windowEnd: rule.window_end || defaultRule.windowEnd,
            summary: rule.template_summary || "",
          });
          resetProfile({
            name: profile.name || "",
            website: profile.website || "",
            industry: profile.industry || "",
            description: profile.description || "",
            timezone: profile.timezone || defaultRule.timezone,
            language_code: profile.language_code || "",
            tone: profile.onboarding?.tone || "",
            keywords: (profile.keywords || []).join(", "),
          });
          setPosts(postsResult.data.posts || []);
          setSavedRule(rule);
        },
        onError: (error) => {
          if (!signal.aborted)
            setMessage(error.message || "Unable to load recurrence.");
        },
      },
    );

    return () => controller.abort();
  }, [callApi, locationId, resetProfile, resetRule]);

  const saveProfile = (profile) => {
    setMessage("");
    return callApi(
      "savingProfile",
      () => recurrenceEndpoints.saveProfile(locationId, profile),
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

  const saveRule = (rule) => {
    setMessage("");
    return callApi(
      "savingRule",
      () =>
        recurrenceEndpoints.saveRule(
          locationId,
          buildRecurrenceRulePayload(rule, savedRule),
        ),
      {
        onSuccess: ({ data }) => {
          setSavedRule(data.rule);
          notify.msgSuccess(data?.message || "Recurrence rule saved.");
        },
        onError: (error) => {
          notify.msgError(error?.message || "Unable to save the rule.");
        },
      },
    );
  };

  const planPosts = () => {
    if (loading.planningPosts) return;
    setMessage("");
    return callApi(
      "planningPosts",
      () => recurrenceEndpoints.planNow(locationId),
      {
        onSuccess: async ({ data, message }) => {
          const planned = data?.planned ?? 0;
          if (planned < 1) {
            notify.msgWarning("No posts were planned.");
            return;
          }
          const count = `Planned ${planned} ${planned === 1 ? "post" : "posts"}.`;
          if (
            data.failedSlots ||
            data.reason === "recurrence_planning_failed"
          ) {
            notify.msgWarning(
              message || `${count} Planning did not complete successfully.`,
            );
          } else if (data.pendingGeneration) {
            notify.msgWarning(
              message || `${count} Some generation jobs are still pending.`,
            );
          } else {
            notify.msgSuccess(count);
          }
          await refreshPosts();
        },
        onError: (error) => {
          const message = error?.message || "Unable to plan posts.";
          if (PLAN_WINDOW_CODES.includes(error?.errors?.[0]?.code)) {
            notify.msgWarning(message);
          } else {
            notify.msgError(message);
          }
        },
      },
    );
  };

  const refreshPosts = () => {
    setMessage("");
    return callApi(
      "refreshingPosts",
      () => recurrenceEndpoints.getPosts(locationId),
      {
        onSuccess: ({ data }) => {
          setPosts(data.posts || []);
        },
        onError: (error) =>
          setMessage(error.message || "Unable to refresh posts."),
      },
    );
  };

  if (!savedRule)
    return <p role="status">{message || "Loading recurrence…"}</p>;

  const locked =
    loading.savingProfile ||
    loading.savingRule ||
    loading.planningPosts ||
    loading.refreshingPosts;

  return (
    <div className="space-y-5 text-sm">
      <form
        className="space-y-4 rounded-xl border border-gray-300 p-5"
        onSubmit={handleProfileSubmit(saveProfile)}
      >
        <h2 className="font-semibold">Location AI profile</h2>

        <fieldset disabled={locked} className="grid gap-6 md:grid-cols-2">
          <FormField
            id="profile-name"
            label="Business name"
            required
            error={profileErrors.name?.message}
          >
            <CustomInput
              id="profile-name"
              {...registerProfile("name", {
                validate: (value) =>
                  Boolean(value.trim()) || "Enter the business name.",
              })}
            />
          </FormField>

          <FormField id="profile-website" label="Website">
            <CustomInput id="profile-website" {...registerProfile("website")} />
          </FormField>

          <FormField id="profile-industry" label="Industry">
            <CustomInput
              id="profile-industry"
              {...registerProfile("industry")}
            />
          </FormField>

          <FormField id="profile-description" label="Description">
            <CustomInput
              id="profile-description"
              {...registerProfile("description")}
            />
          </FormField>

          <FormField id="profile-timezone" label="Timezone">
            <CustomInput
              id="profile-timezone"
              {...registerProfile("timezone")}
            />
          </FormField>

          <FormField id="profile-language" label="Language">
            <CustomInput
              id="profile-language"
              {...registerProfile("language_code")}
            />
          </FormField>

          <FormField id="profile-tone" label="Writing tone">
            <CustomInput id="profile-tone" {...registerProfile("tone")} />
          </FormField>

          <FormField id="profile-keywords" label="Keywords (comma separated)">
            <CustomInput
              id="profile-keywords"
              {...registerProfile("keywords")}
            />
          </FormField>
        </fieldset>

        <CustomButton
          type="submit"
          name="Save AI profile"
          loading={loading.savingProfile}
          disabled={locked}
        />
      </form>

      <form
        className="space-y-4 rounded-xl border border-gray-300 p-5"
        onSubmit={handleRuleSubmit(saveRule)}
      >
        <h2 className="font-semibold">Recurrence rule</h2>

        <div className="grid gap-6 md:grid-cols-2">
          <FormField
            id="rule-enabled"
            label="Enable recurrence"
            type="checkbox"
          >
            <CustomCheckbox id="rule-enabled" {...register("enabled")} />
          </FormField>

          <FormField id="rule-images" label="Enable AI images" type="checkbox">
            <CustomCheckbox
              id="rule-images"
              {...register("ai_image_enabled")}
            />
          </FormField>

          <FormField id="rule-mode" label="Mode">
            <Controller
              name="mode"
              control={control}
              render={({ field }) => (
                <CustomSelect
                  id="rule-mode"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  options={modeOptions}
                  required
                  disabled={locked}
                />
              )}
            />
          </FormField>

          <FormField id="rule-frequency" label="Frequency">
            <Controller
              name="frequency"
              control={control}
              render={({ field }) => (
                <CustomSelect
                  id="rule-frequency"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  options={frequencyOptions}
                  required
                  disabled={locked}
                />
              )}
            />
          </FormField>

          <FormField
            id="rule-count"
            label="Posts per period"
            error={ruleErrors.count?.message}
          >
            <CustomInput
              id="rule-count"
              type="number"
              {...register("count", {
                valueAsNumber: true,
                validate: (count) =>
                  (Number.isInteger(count) &&
                    count >= 1 &&
                    count <= (getValues("frequency") === "daily" ? 10 : 30)) ||
                  "Enter a valid post count.",
              })}
            />
          </FormField>

          <FormField id="rule-timezone" label="Schedule timezone">
            <CustomInput id="rule-timezone" {...register("timezone")} />
          </FormField>

          <FormField
            id="rule-window-start"
            label="Window start"
            error={ruleErrors.windowStart?.message}
          >
            <CustomInput
              id="rule-window-start"
              type="time"
              {...register("windowStart", {
                required: "Select a start time.",
              })}
            />
          </FormField>

          <FormField
            id="rule-window-end"
            label="Window end"
            error={ruleErrors.windowEnd?.message}
          >
            <CustomInput
              id="rule-window-end"
              type="time"
              {...register("windowEnd", {
                validate: (end) =>
                  (end && getValues("windowStart") < end) ||
                  "Select a valid time window.",
              })}
            />
          </FormField>

          <FormField
            id="rule-summary"
            label="Post instructions"
            error={ruleErrors.summary?.message}
          >
            <CustomTextarea
              id="rule-summary"
              rows={3}
              {...register("summary", {
                validate: (summary) =>
                  !getValues("enabled") ||
                  Boolean(summary.trim()) ||
                  "Enter post instructions before enabling recurrence.",
              })}
            />
          </FormField>
        </div>

        <div className="flex flex-wrap gap-3">
          <CustomButton
            type="submit"
            name="Save rule"
            loading={loading.savingRule}
            disabled={locked}
          />

          <CustomButton
            type="button"
            name="Plan now"
            variant="purple_white"
            loading={loading.planningPosts}
            disabled={locked || !savedRule.enabled}
            onClick={planPosts}
          />

          <CustomButton
            type="button"
            name="Refresh posts"
            variant="white"
            loading={loading.refreshingPosts}
            disabled={locked}
            onClick={refreshPosts}
          />
        </div>
      </form>

      {message && <p role="status">{message}</p>}
      <section className="space-y-2 rounded-xl border border-gray-300 p-5">
        <h2 className="font-semibold">Planned posts</h2>
        {posts.length ? (
          <ul className="space-y-2">
            {posts.map((post) => (
              <li key={post.id}>
                {post.summary} · {post.ai_status || post.status}
                {post.planned_for
                  ? ` · ${new Date(post.planned_for).toLocaleString()}`
                  : ""}
              </li>
            ))}
          </ul>
        ) : (
          <p>No planned posts yet.</p>
        )}
      </section>
    </div>
  );
}

export default function RecurranceLab() {
  const { activeLocation } = useLocation();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        heading="Recurrence Lab"
        subHeading="Plan recurring Google Business Profile posts"
      />

      {activeLocation ? (
        <LocationRecurrence key={activeLocation} locationId={activeLocation} />
      ) : (
        <p role="status">Select a location to manage recurrence.</p>
      )}
    </div>
  );
}
