// apps/api/src/routes/recurrence.js
import { Router } from "express";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import crypto from "crypto";
import { DateTime } from "luxon";
import { col } from "../lib/mongo.js";
import { authenticate } from "../middleware/auth.js";
import { generationRateLimit, mutationRateLimit } from "../middleware/rateLimit.js";
import { planForRule } from "../services/recurrencePlanner.js";
import { googleWorkFence } from "../services/googleConnection.js";
import { calculateRecurrenceSchedule, recurrenceDay, recurrenceSlots, recurrenceStatus } from "../services/recurrenceSchedule.js";
import { materializeRecurrenceSlots, previewRecurrence, supersedeOldRecurrencePosts } from "../services/scheduledRecurrence.js";
import {
  toApiError,
} from "../services/ownership.js";
import { auditFailure, auditSuccess } from "../services/auditLog.js";
import { assertRecurrenceTimezone, isLocationTimezone, requireLocationTimezone } from "../services/locationTimezone.js";
import {
  buildAiRecurrenceScope,
  requireAiRecurrenceLocationAccess,
  LOCATION_AI_PROFILE_SCHEMA_VERSION,
} from "../services/locationAiProfile.js";

const router = Router();

const badRequest = (res, message, field) => sendError(res, {
  statusCode: 400,
  message,
  errors: [{ code: "bad_request", message, field }],
});
const LOCATION_READ_ROLES = Object.freeze(["owner", "admin", "manager", "viewer"]);
const LOCATION_OPERATION_ROLES = Object.freeze(["owner", "admin", "manager"]);

const BOOL = (v) => v === true || v === "true" || v === 1 || v === "1";

const timezoneError = (code, message) => Object.assign(new Error(message), { status: 409, code });

function normHHMM(s) {
  const m = String(s || "").trim().match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]), mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function clampInt(n, lo, hi) {
  const x = Number(n);
  if (!Number.isInteger(x) || x < lo || x > hi) return null;
  return x;
}

const FREQ = new Set(["daily", "weekly", "monthly", "yearly"]);
const MODE = new Set(["auto", "manual"]);

function effectiveRuleConfiguration(rule) {
  return {
    enabled: BOOL(rule.enabled),
    mode: String(rule.mode || "manual").trim().toLowerCase(),
    frequency: String(rule.frequency || "weekly").trim().toLowerCase(),
    count: Number(rule.count ?? 1),
    timezone: rule.timezone,
    start_date: rule.start_date === "" ? null : rule.start_date ?? null,
    end_date: rule.end_date === "" ? null : rule.end_date ?? null,
    window_start: normHHMM(rule.window_start || "10:00"),
    window_end: normHHMM(rule.window_end || "18:00"),
    template_summary: String(rule.template_summary ?? "").trim(),
    template_image_url: rule.template_image_url ? String(rule.template_image_url) : null,
    template_cta_url: rule.template_cta_url ? String(rule.template_cta_url) : null,
    template_cta_type: String(rule.template_cta_type || "").trim().toUpperCase() || null,
    template_language_code: String(rule.template_language_code || "").trim() || "en-US",
    template_topic_type: String(rule.template_topic_type || "").trim().toUpperCase() || "STANDARD",
    ai_image_enabled: BOOL(rule.ai_image_enabled),
  };
}

function recurrenceRevisionConflict(res) {
  return sendError(res, { statusCode: 409, message: "The recurrence rule changed. Reload it and try again.",
    errors: [{ code: "recurrence_revision_conflict", message: "Reload the saved recurrence rule." }] });
}

export function parseLocationAiProfilePatch(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw Object.assign(new Error("Invalid profile"), { status: 400, code: "bad_request" });
  }
  const limits = { name: 200, website: 300, industry: 120, description: 2000, timezone: 100, language_code: 20, tone: 80 };
  const patch = {};
  for (const [field, limit] of Object.entries(limits)) {
    if (!Object.hasOwn(body, field)) continue;
    if (typeof body[field] !== "string" || body[field].length > limit) {
      throw Object.assign(new Error(`Invalid ${field}`), { status: 400, code: "bad_request", field });
    }
    patch[field === "tone" ? "onboarding.tone" : field] = body[field].trim();
  }
  if (patch.timezone !== undefined && !isLocationTimezone(patch.timezone)) {
    throw Object.assign(new Error("Invalid timezone"), { status: 400, code: "bad_request", field: "timezone" });
  }
  if (Object.hasOwn(body, "keywords")) {
    if (!Array.isArray(body.keywords) || body.keywords.length > 50 ||
      body.keywords.some((value) => typeof value !== "string" || value.length > 200)) {
      throw Object.assign(new Error("Invalid keywords"), { status: 400, code: "bad_request", field: "keywords" });
    }
    patch.keywords = body.keywords.map((value) => value.trim()).filter(Boolean);
  }
  return patch;
}

export async function locationAiProfileHandler(req, res, deps = {}) {
  try {
    const locationId = req.query.locationId;
    if (typeof locationId !== "string" || !locationId.trim() || locationId.length > 200) return badRequest(res, "locationId required");
    const userId = req.user.user_id;
    const { location } = await (deps.requireAccess || requireAiRecurrenceLocationAccess)({ userId, locationId, env: deps.env });
    const collection = deps.getCollection || col;
    const profiles = await collection("location_ai_profiles");
    const scope = { user_id: userId, location_id: location.id };
    const matches = await profiles.find(scope).limit(2).toArray();
    if (matches.length > 1 || (matches[0] && matches[0].schema_version !== LOCATION_AI_PROFILE_SCHEMA_VERSION)) {
      return sendError(res, { statusCode: 409, message: "Location AI profile is ambiguous or unsupported",
        errors: [{ code: "location_ai_profile_conflict", message: "Location AI profile is ambiguous or unsupported" }] });
    }
    if (req.method === "PUT") {
      const patch = parseLocationAiProfilePatch(req.body);
      if (!Object.keys(patch).length) return badRequest(res, "No supported profile fields supplied");
      const now = deps.now ?? new Date();
      const save = async (session) => {
        if (patch.timezone !== undefined) {
          const current = await profiles.findOne(scope, { session });
          const previous = current?.timezone ?? null;
          if (Object.hasOwn(req.body, "expectedTimezone") && req.body.expectedTimezone !== previous) {
            throw timezoneError("location_timezone_changed", "The saved timezone changed. Reload the AI Profile.");
          }
          if (patch.timezone !== previous) {
            await reviseLocationTimezone({ collection, scope, timezone: patch.timezone, previous, now, session, body: req.body });
          }
        }
        await profiles.updateOne({ ...scope, schema_version: LOCATION_AI_PROFILE_SCHEMA_VERSION },
          { $set: { ...patch, updated_at: now }, $setOnInsert: { created_at: now } }, { upsert: true, session });
      };
      if (patch.timezone !== undefined) {
        await (deps.createFence || googleWorkFence)(location, { requireTransaction: true }).commit(save);
      } else await save();
    }
    const profile = await profiles.findOne(scope, { projection: {
      _id: 0, name: 1, website: 1, industry: 1, description: 1, timezone: 1, language_code: 1, keywords: 1, "onboarding.tone": 1,
    } });
    return sendSuccess(res, { data: { profile, timezone: isLocationTimezone(profile?.timezone) ? profile.timezone : null },
      message: "Location AI profile loaded" });
  } catch (error) {
    return toApiError(res, error);
  }
}

async function reviseLocationTimezone({ collection, scope, timezone, previous, now, session, body }) {
  const rules = await collection("recurrence_rules");
  const rule = await rules.findOne(scope, { session });
  if (!rule || rule.timezone === timezone) return;
  const posts = await collection("posts");
  if (await posts.findOne({
    ...scope, recurrence_rule_id: rule.id, recurrence_user_edited_at: null,
    $or: [{ status: "publishing" }, { paused_reason: "google_publish_uncertain" }],
  }, { session, projection: { _id: 1 } })) {
    throw timezoneError("timezone_publication_in_progress", "Resolve the in-progress or uncertain recurring publication before changing timezone.");
  }

  const hasDates = rule.start_date && rule.end_date;
  const oldZone = isLocationTimezone(previous) ? previous : rule.timezone;
  const newDay = DateTime.fromJSDate(now, { zone: timezone });
  const oldDay = isLocationTimezone(oldZone) ? DateTime.fromJSDate(now, { zone: oldZone }) : newDay;
  const transitionStart = DateTime.min(oldDay.startOf("day"), newDay.startOf("day")).toJSDate();
  const transitionEnd = DateTime.max(oldDay.plus({ days: 1 }).startOf("day"), newDay.plus({ days: 1 }).startOf("day")).toJSDate();
  const alreadyPublished = rule.enabled && await posts.findOne({
    ...scope, recurrence_rule_id: rule.id, status: "published",
    planned_for: { $gte: transitionStart, $lt: transitionEnd },
  }, { session, projection: { _id: 1 } });
  const resumeAt = alreadyPublished && (!rule.timezone_resume_at || rule.timezone_resume_at < transitionEnd)
    ? transitionEnd : rule.timezone_resume_at ?? null;
  const future = (zone, resume = rule.timezone_resume_at) => hasDates && isLocationTimezone(zone) &&
    calculateRecurrenceSchedule({ ...rule, timezone: zone, timezone_resume_at: resume })
      .find(({ plannedFor }) => plannedFor > now)?.plannedFor;
  const next = rule.enabled ? future(timezone, resumeAt) : null;
  if (rule.enabled && (!hasDates || next || future(oldZone)) &&
      (body.confirmTimezoneChange !== true || !Object.hasOwn(body, "expectedTimezone"))) {
    throw timezoneError("timezone_confirmation_required", "Confirm the timezone change to replan future recurring posts.");
  }
  const revision = rule.schedule_revision ?? null;
  const revised = {
    ...rule, timezone, schedule_revision: (revision ?? 0) + 1, next_slot_at: next || null,
  };
  const result = await rules.updateOne({ ...scope, id: rule.id, schedule_revision: revision }, {
    $set: { timezone, timezone_resume_at: resumeAt, schedule_revision: revised.schedule_revision, next_slot_at: revised.next_slot_at, updated_at: now },
  }, { session });
  if (result.matchedCount !== 1) throw timezoneError("recurrence_revision_conflict", "The recurrence rule changed. Reload and try again.");
  await supersedeOldRecurrencePosts(posts, revised, now, { session, futureOnly: true });
}

router.get("/profile", authenticate, locationAiProfileHandler);
router.put("/profile", authenticate, mutationRateLimit, locationAiProfileHandler);

router.get("/", authenticate, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const locationId = String(req.query.locationId || "").trim();
    if (!locationId) {
      return badRequest(res, "locationId required");
    }

    const { location: loc } = await requireAiRecurrenceLocationAccess({
      userId,
      locationId,
      provider: "google",
      allowedRoles: LOCATION_READ_ROLES,
    });

    const rules = await col("recurrence_rules");
    const rule = await rules.findOne(
      buildAiRecurrenceScope(loc),
      { projection: { _id: 0 } }
    );

    return sendSuccess(res, { data: { rule: rule || null }, message: "Recurrence rule loaded" });
  } catch (e) {
    return toApiError(res, e);
  }
});

export async function saveRecurrenceRule(req, res, {
  requireAccess = requireAiRecurrenceLocationAccess, getCollection = col,
  writeSuccessAudit = auditSuccess, writeFailureAudit = auditFailure, now = new Date(),
  readTimezone = requireLocationTimezone, createFence = googleWorkFence,
} = {}) {
  let auditTarget = {};
  try {
    const userId = req.user.user_id;
    const locationId = String(req.query.locationId || "").trim();
    if (!locationId) {
      return badRequest(res, "locationId required");
    }

    const { location: loc, membership, authorizationMode } = await requireAccess({
      userId,
      locationId,
      provider: "google",
      allowedRoles: LOCATION_OPERATION_ROLES,
    });
    auditTarget = {
      target_type: "recurrence_rule",
      organization_id: loc.organization_id,
      client_id: loc.client_id,
      location_id: loc.id,
      provider: "google",
      metadata: authorizationMode === "user_location"
        ? { authorization_mode: "user_location" }
        : { membership_role: membership?.role || null },
    };

    const body = req.body || {};

    const enabled = BOOL(body.enabled);
    const mode = String(body.mode || "manual").trim().toLowerCase();
    const frequency = String(body.frequency || "weekly").trim().toLowerCase();
    const count = clampInt(body.count ?? body.postsPerPeriod ?? 1, 1, 30);

    const windowStart = normHHMM(body.windowStart || body.window_start || "10:00");
    const windowEnd = normHHMM(body.windowEnd || body.window_end || "18:00");

    const template = body.template || {};
    const aiImageEnabled = BOOL(body.ai_image_enabled ?? body.aiImageEnabled ?? false);
    const templateSummary = String(template.summary ?? body.template_summary ?? "").trim();
    const templateImageUrl = template.imageUrl ?? body.template_image_url ?? null;
    const templateCtaUrl = template.callToActionUrl ?? body.template_cta_url ?? null;
    const templateCtaType = template.callToActionType ?? body.template_cta_type ?? null;
    const templateLanguageCode = template.languageCode ?? body.template_language_code ?? "en-US";
    const templateTopicType = template.topicType ?? body.template_topic_type ?? "STANDARD";

    if (!MODE.has(mode)) {
      return badRequest(res, "mode must be auto|manual", "mode");
    }
    if (!FREQ.has(frequency)) {
      return badRequest(res, "frequency must be daily|weekly|monthly|yearly", "frequency");
    }
    if (!count) {
      return badRequest(res, "count must be 1..30", "count");
    }
    if (!windowStart || !windowEnd) {
      return badRequest(res, "windowStart/windowEnd must be HH:MM", !windowStart ? "windowStart" : "windowEnd");
    }
    if (windowEnd <= windowStart) {
      return badRequest(res, "windowEnd must be after windowStart", "windowEnd");
    }
    if (enabled && !templateSummary) {
      return badRequest(res, "template.summary is required when enabled", "template.summary");
    }

    const MAX_PER_DAY = 10;
    if (frequency === "daily" && count > MAX_PER_DAY) {
      return badRequest(res, `daily count too high (max ${MAX_PER_DAY})`, "count");
    }

    const rules = await getCollection("recurrence_rules");
    const scope = buildAiRecurrenceScope(loc);

    const save = async (session) => {
      const timezone = await readTimezone(loc, { collection: getCollection, session });
      if (body.timezone != null && String(body.timezone).trim() !== timezone) {
        throw timezoneError("recurrence_timezone_mismatch", "Change the schedule timezone in the Location AI Profile.");
      }
      const existing = await rules.findOne(scope, { session, projection: { _id: 0 } });
      const revision = existing?.schedule_revision ?? null;
      if (Object.hasOwn(body, "expectedRevision")) {
        const expected = body.expectedRevision;
        if (expected !== null && (!Number.isSafeInteger(expected) || expected < 1)) {
          throw Object.assign(new Error("expectedRevision must be a positive integer or null"), { status: 400, code: "bad_request" });
        }
        if (expected !== revision) return null;
      }
      const startDate = Object.hasOwn(body, "startDate") ? body.startDate : body.start_date ?? existing?.start_date ?? null;
      const endDate = Object.hasOwn(body, "endDate") ? body.endDate : body.end_date ?? existing?.end_date ?? null;

      const configuration = effectiveRuleConfiguration({
        enabled,
        mode,
        frequency,
        count,
        timezone,
        window_start: windowStart,
        window_end: windowEnd,
        start_date: startDate,
        end_date: endDate,
        template_summary: templateSummary,
        template_image_url: templateImageUrl,
        template_cta_url: templateCtaUrl,
        template_cta_type: templateCtaType,
        template_language_code: templateLanguageCode,
        template_topic_type: templateTopicType,
        ai_image_enabled: aiImageEnabled,
      });
      const slots = enabled || configuration.start_date !== null || configuration.end_date !== null
        ? calculateRecurrenceSchedule({ ...configuration, timezone_resume_at: existing?.timezone_resume_at }) : [];
      const revisionScope = existing
        ? { ...scope, id: existing.id, schedule_revision: revision }
        : { ...scope, id: { $exists: false } };

      if (existing) {
        const savedConfiguration = effectiveRuleConfiguration(existing);
        if (Object.keys(configuration).every((field) => configuration[field] === savedConfiguration[field])) {
          // The scoped revision read is the no-op's concurrency check and returns current scheduler metadata.
          const current = await rules.findOne(revisionScope, { session, projection: { _id: 0 } });
          return current ? { rule: current, unchanged: true } : null;
        }
      }

      const nextSlot = enabled ? slots.find(({ plannedFor }) => plannedFor > now)?.plannedFor : null;
      if (enabled && !nextSlot) throw Object.assign(new Error("This schedule has no remaining posting slots. Choose a future date or time window."), { status: 400, code: "bad_request" });
      const doc = {
        ...configuration,
        id: existing?.id || crypto.randomUUID(),
        ...scope,
        organization_id: loc.organization_id,
        client_id: loc.client_id,
        schedule_revision: (revision ?? 0) + 1,
        next_slot_at: nextSlot,
        last_planned_at: null,
        last_error: null,
        updated_at: now,
      };

      let saved;
      try {
        saved = await rules.findOneAndUpdate(
          revisionScope,
          { $set: doc, $setOnInsert: { created_at: now } },
          { session, upsert: !existing, returnDocument: "after", includeResultMetadata: false, projection: { _id: 0 } },
        );
      } catch (error) {
        if (error?.code !== 11000) throw error;
      }
      if (!saved) return null;
      if (existing) await supersedeOldRecurrencePosts(await getCollection("posts"), doc, now, { session });
      return { rule: saved, unchanged: false };
    };

    const outcome = await createFence(loc, { requireTransaction: true }).commit(save);
    if (!outcome) return recurrenceRevisionConflict(res);
    if (outcome.unchanged) return sendSuccess(res, { data: outcome, message: "Recurrence rule is already up to date." });

    await writeSuccessAudit(req, "recurrence.rule.upsert", {
      ...auditTarget,
      target_id: outcome.rule.id,
      metadata: { ...(auditTarget.metadata || {}), enabled, mode, frequency, count },
    });

    return sendSuccess(res, { data: outcome, message: "Recurrence rule saved" });
  } catch (e) {
    await writeFailureAudit(req, "recurrence.rule.upsert", {
      ...auditTarget,
      metadata: { ...(auditTarget.metadata || {}), reason: e?.message || e?.code || "server_error" },
    });
    return toApiError(res, e);
  }
}

router.put("/", authenticate, mutationRateLimit, saveRecurrenceRule);

function positiveListInteger(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export async function recurringPostsHandler(req, res, {
  requireAccess = requireAiRecurrenceLocationAccess,
  getCollection = col,
} = {}) {
  try {
    const userId = req.user.user_id;
    const locationId = typeof req.query.locationId === "string" ? req.query.locationId.trim() : "";
    if (!locationId) {
      return badRequest(res, "locationId required");
    }

    const page = positiveListInteger(req.query.page, 1);
    const requestedPerPage = positiveListInteger(req.query.perPage, 5);
    if (!page || !requestedPerPage) return badRequest(res, "page and perPage must be positive integers");
    const perPage = Math.min(requestedPerPage, 100);
    const skip = (page - 1) * perPage;
    if (!Number.isSafeInteger(skip)) return badRequest(res, "Requested page is too large");

    const { location: loc } = await requireAccess({
      userId,
      locationId,
      provider: "google",
      allowedRoles: LOCATION_READ_ROLES,
    });

    const posts = await getCollection("posts");
    const filter = { ...buildAiRecurrenceScope(loc), recurrence_rule_id: { $ne: null } };
    const total = await posts.countDocuments(filter);
    const rows = skip < total ? await posts
      .find(filter, { projection: { _id: 0 } })
      .sort({ planned_for: -1, id: -1 })
      .skip(skip)
      .limit(perPage)
      .toArray() : [];

    return sendSuccess(res, {
      data: { posts: rows, page, perPage, total, totalPages: Math.ceil(total / perPage) },
      message: "Recurring posts loaded",
    });
  } catch (e) {
    return toApiError(res, e);
  }
}

router.get("/posts", authenticate, recurringPostsHandler);

export async function scheduleAction(req, res, {
  requireAccess = requireAiRecurrenceLocationAccess, getCollection = col,
  now = new Date(), enqueue, createFence = getCollection === col ? googleWorkFence : undefined,
  readTimezone = getCollection === col ? requireLocationTimezone : null,
} = {}) {
  try {
    const locationId = typeof req.query.locationId === "string" ? req.query.locationId.trim() : "";
    if (!locationId) return badRequest(res, "locationId required");
    const { location } = await requireAccess({ userId: req.user.user_id, locationId, provider: "google" });
    const rules = await getCollection("recurrence_rules");
    const rule = await rules.findOne(buildAiRecurrenceScope(location));
    if (readTimezone) assertRecurrenceTimezone(rule, await readTimezone(location));
    const posts = await getCollection("posts");
    if (req.method === "GET") {
      return sendSuccess(res, { data: await previewRecurrence(rule, posts, now), message: "Schedule loaded" });
    }
    const status = recurrenceStatus(rule, now);
    if (status !== "active") {
      const message = status === "expired" ? "This schedule has expired. Save a new date range to resume generation."
        : "Save and enable a date-bounded schedule before generating posts.";
      return sendError(res, { statusCode: 409, message,
        errors: [{ code: "recurrence_schedule_inactive", message: "Check the saved schedule settings." }] });
    }
    const today = recurrenceDay(now, rule);
    const slots = [];
    for (const slot of recurrenceSlots(rule, { from: now })) {
      if (slot.date !== today) break;
      if (slot.plannedFor > now) slots.push(slot);
    }
    if (!slots.length) {
      return sendError(res, { statusCode: 409, message: "No upcoming posting slots remain today in the schedule timezone.",
        errors: [{ code: "recurrence_no_future_slots", message: "Check the upcoming schedule." }] });
    }
    const counts = await materializeRecurrenceSlots({ rule, location, slots, now, rules, posts, enqueue, createFence });
    const message = counts.pending ? `${counts.queued} queued. ${counts.pending} awaiting queue recovery.`
      : counts.queued ? `${counts.queued} ${counts.queued === 1 ? "post" : "posts"} queued for generation.`
        : counts.failed ? "Some slots need attention. Check the schedule or Posts."
          : counts.alreadyQueued ? "Today's remaining posts are already being processed."
            : counts.alreadyGenerated ? "Today's remaining posts have already been generated."
              : "The schedule changed. Refresh it and try again.";
    return sendSuccess(res, { data: counts, message });
  } catch (error) {
    return toApiError(res, error);
  }
}

router.get("/preview", authenticate, scheduleAction);
router.post("/generate-today", authenticate, generationRateLimit, scheduleAction);

const PLAN_ERRORS = {
  recurrence_slots_already_planned: [409, "All available posting slots are already planned.", "Wait for the next eligible posting window."],
  recurrence_no_future_slots: [409, "No future posting slots remain in the current planning window.", "Try in the next posting window or adjust the rule."],
  recurrence_no_slots_in_horizon: [409, "This rule has no posting slots within the current planning horizon.", "Try when the next posting window is closer."],
  recurrence_rule_not_enabled: [404, "No enabled recurrence rule exists for this location.", "Save and enable a rule before planning."],
  recurrence_invalid_configuration: [409, "The saved recurrence rule has an invalid schedule.", "Review its timezone, frequency, post count, and posting window."],
  location_not_bound: [409, "This location needs a valid Google connection.", "Reconnect Google and verify the selected location."],
  location_ai_profile_missing: [409, "Save a location AI profile before planning posts.", "Open the location AI profile and save your settings."],
  location_ai_profile_ambiguous: [409, "More than one AI profile matches this location.", "Resolve the profile conflict before planning posts."],
  location_ai_profile_version_unsupported: [409, "The location AI profile uses an unsupported version.", "Update the profile before planning posts."],
  recurrence_planning_failed: [503, "Unable to save newly planned posts right now.", "Try again shortly."],
};

function planError(res, reason) {
  const code = Object.hasOwn(PLAN_ERRORS, reason) ? reason : "recurrence_planning_failed";
  const [statusCode, message, guidance] = PLAN_ERRORS[code];
  return sendError(res, { statusCode, message, errors: [{ code, message: guidance }] });
}

export async function planNowHandler(req, res, {
  requireAccess = requireAiRecurrenceLocationAccess,
  getCollection = col,
  plan = planForRule,
  writeSuccessAudit = auditSuccess,
  writeFailureAudit = auditFailure,
} = {}) {
  let auditTarget = {};
  try {
    const userId = req.user.user_id;
    const locationId = String(req.query.locationId || "").trim();
    if (!locationId) {
      return badRequest(res, "locationId required");
    }

    const { location: loc, membership, authorizationMode } = await requireAccess({
      userId,
      locationId,
      provider: "google",
      allowedRoles: LOCATION_OPERATION_ROLES,
    });
    auditTarget = {
      target_type: "recurrence_rule",
      organization_id: loc.organization_id,
      client_id: loc.client_id,
      location_id: loc.id,
      provider: "google",
      metadata: authorizationMode === "user_location"
        ? { authorization_mode: "user_location" }
        : { membership_role: membership?.role || null },
    };

    const rules = await getCollection("recurrence_rules");
    const rule = await rules.findOne(
      {
        ...buildAiRecurrenceScope(loc),
        enabled: true,
      },
      { projection: { _id: 0 } }
    );

    if (!rule) {
      return planError(res, "recurrence_rule_not_enabled");
    }
    if (rule.schedule_revision && rule.start_date && rule.end_date) {
      return sendError(res, { statusCode: 409, message: "This schedule runs automatically. Use Generate Today's Posts for early generation.",
        errors: [{ code: "recurrence_uses_automatic_schedule", message: "Open Recurrence Lab to view the schedule." }] });
    }
    if (rule.schedule_revision) {
      return sendError(res, { statusCode: 409, message: "Save a date-bounded rule before planning in the new timezone.",
        errors: [{ code: "recurrence_schedule_inactive", message: "Open Recurrence Lab and set the schedule dates." }] });
    }

    const out = await plan(rule);
    const writeAudit = out.planned ? writeSuccessAudit : writeFailureAudit;
    await writeAudit(req, "recurrence.plan_now", {
      ...auditTarget,
      target_id: rule.id,
      metadata: {
        ...(auditTarget.metadata || {}),
        ...out,
      },
    });
    if (!out.planned) return planError(res, out.reason);
    const created = out.planned === 1 ? "Planned 1 post." : `Planned ${out.planned} posts.`;
    const message = out.failedSlots || out.reason === "recurrence_planning_failed"
      ? `${created} Planning did not complete successfully.`
      : out.pendingGeneration ? `${created} Some generation jobs are still pending.` : created;
    return sendSuccess(res, { data: { ok: true, ...out }, message });
  } catch (e) {
    await writeFailureAudit(req, "recurrence.plan_now", {
      ...auditTarget,
      metadata: { ...(auditTarget.metadata || {}), reason: e?.code || "recurrence_planning_failed" },
    });
    if (e?.status && e?.code) return toApiError(res, e);
    return planError(res, "recurrence_planning_failed");
  }
}

router.post("/plan-now", authenticate, generationRateLimit, planNowHandler);

export default router;
