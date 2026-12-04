// apps/api/src/routes/recurrence.js
import { Router } from "express";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import crypto from "crypto";
import { col } from "../lib/mongo.js";
import { authenticate } from "../middleware/auth.js";
import { generationRateLimit, mutationRateLimit } from "../middleware/rateLimit.js";
import { planForRule } from "../services/recurrencePlanner.js";
import {
  toApiError,
} from "../services/ownership.js";
import { auditFailure, auditSuccess } from "../services/auditLog.js";
import {
  buildAiRecurrenceScope,
  requireAiRecurrenceLocationAccess,
  LOCATION_AI_PROFILE_SCHEMA_VERSION,
} from "../services/locationAiProfile.js";

const router = Router();

const badRequest = (res, message) => sendError(res, {
  statusCode: 400,
  message,
  errors: [{ code: "bad_request", message }],
});
const LOCATION_READ_ROLES = Object.freeze(["owner", "admin", "manager", "viewer"]);
const LOCATION_OPERATION_ROLES = Object.freeze(["owner", "admin", "manager"]);

const BOOL = (v) => v === true || v === "true" || v === 1 || v === "1";

function isValidTz(tz) {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function normHHMM(s) {
  const m = String(s || "").trim().match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]), mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function clampInt(n, lo, hi) {
  const x = Number(n);
  if (!Number.isFinite(x)) return null;
  const v = Math.floor(x);
  if (v < lo || v > hi) return null;
  return v;
}

const FREQ = new Set(["daily", "weekly", "monthly", "yearly"]);
const MODE = new Set(["auto", "manual"]);

export function parseLocationAiProfilePatch(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw Object.assign(new Error("Invalid profile"), { status: 400, code: "bad_request" });
  }
  const limits = { name: 200, website: 300, industry: 120, description: 2000, timezone: 100, language_code: 20, tone: 80 };
  const patch = {};
  for (const [field, limit] of Object.entries(limits)) {
    if (!Object.hasOwn(body, field)) continue;
    if (typeof body[field] !== "string" || body[field].length > limit) {
      throw Object.assign(new Error(`Invalid ${field}`), { status: 400, code: "bad_request" });
    }
    patch[field === "tone" ? "onboarding.tone" : field] = body[field].trim();
  }
  if (patch.timezone !== undefined && !isValidTz(patch.timezone)) {
    throw Object.assign(new Error("Invalid timezone"), { status: 400, code: "bad_request" });
  }
  if (Object.hasOwn(body, "keywords")) {
    if (!Array.isArray(body.keywords) || body.keywords.length > 50 ||
      body.keywords.some((value) => typeof value !== "string" || value.length > 200)) {
      throw Object.assign(new Error("Invalid keywords"), { status: 400, code: "bad_request" });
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
    const profiles = await (deps.getCollection || col)("location_ai_profiles");
    const scope = { user_id: userId, location_id: location.id };
    const matches = await profiles.find(scope).limit(2).toArray();
    if (matches.length > 1 || (matches[0] && matches[0].schema_version !== LOCATION_AI_PROFILE_SCHEMA_VERSION)) {
      return sendError(res, { statusCode: 409, message: "Location AI profile is ambiguous or unsupported",
        errors: [{ code: "location_ai_profile_conflict", message: "Location AI profile is ambiguous or unsupported" }] });
    }
    if (req.method === "PUT") {
      const patch = parseLocationAiProfilePatch(req.body);
      if (!Object.keys(patch).length) return badRequest(res, "No supported profile fields supplied");
      const now = new Date();
      await profiles.updateOne({ ...scope, schema_version: LOCATION_AI_PROFILE_SCHEMA_VERSION },
        { $set: { ...patch, updated_at: now }, $setOnInsert: { created_at: now } }, { upsert: true });
    }
    const profile = await profiles.findOne(scope, { projection: {
      _id: 0, name: 1, website: 1, industry: 1, description: 1, timezone: 1, language_code: 1, keywords: 1, "onboarding.tone": 1,
    } });
    return sendSuccess(res, { data: { profile }, message: "Location AI profile loaded" });
  } catch (error) {
    return toApiError(res, error);
  }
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

router.put("/", authenticate, mutationRateLimit, async (req, res) => {
  let auditTarget = {};
  try {
    const userId = req.user.user_id;
    const locationId = String(req.query.locationId || "").trim();
    if (!locationId) {
      return badRequest(res, "locationId required");
    }

    const { location: loc, membership, authorizationMode } = await requireAiRecurrenceLocationAccess({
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

    const enabled = !!body.enabled;
    const mode = String(body.mode || "manual").trim().toLowerCase();
    const frequency = String(body.frequency || "weekly").trim().toLowerCase();
    const count = clampInt(body.count ?? body.postsPerPeriod ?? 1, 1, 30);

    const timezone = String(body.timezone || "Asia/Kolkata").trim();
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
      return badRequest(res, "mode must be auto|manual");
    }
    if (!FREQ.has(frequency)) {
      return badRequest(res, "frequency must be daily|weekly|monthly|yearly");
    }
    if (!count) {
      return badRequest(res, "count must be 1..30");
    }
    if (!isValidTz(timezone)) {
      return badRequest(res, "invalid timezone");
    }
    if (!windowStart || !windowEnd) {
      return badRequest(res, "windowStart/windowEnd must be HH:MM");
    }
    if (windowEnd <= windowStart) {
      return badRequest(res, "windowEnd must be after windowStart");
    }
    if (enabled && !templateSummary) {
      return badRequest(res, "template.summary is required when enabled");
    }

    const MAX_PER_DAY = 10;
    if (frequency === "daily" && count > MAX_PER_DAY) {
      return badRequest(res, `daily count too high (max ${MAX_PER_DAY})`);
    }

    const rules = await col("recurrence_rules");
    const now = new Date();

    const existing = await rules.findOne(
      buildAiRecurrenceScope(loc),
      { projection: { id: 1, enabled: 1, mode: 1 } }
    );

    const doc = {
      id: existing?.id || crypto.randomUUID(),
      user_id: userId,
      organization_id: loc.organization_id,
      client_id: loc.client_id,
      location_id: locationId,

      enabled,
      mode,
      frequency,
      count,
      timezone,
      window_start: windowStart,
      window_end: windowEnd,

      template_summary: templateSummary,
      template_image_url: templateImageUrl ? String(templateImageUrl) : null,
      template_cta_url: templateCtaUrl ? String(templateCtaUrl) : null,
      template_cta_type: templateCtaType ? String(templateCtaType).trim().toUpperCase() : null,
      template_language_code: String(templateLanguageCode || "en-US").trim(),
      template_topic_type: String(templateTopicType || "STANDARD").trim().toUpperCase(),

      last_planned_at: null,
      last_error: null,

      created_at: existing ? undefined : now,
      updated_at: now,
      ai_image_enabled: aiImageEnabled,
    };

    const setDoc = { ...doc };
    delete setDoc.created_at;

    await rules.updateOne(
      buildAiRecurrenceScope(loc),
      {
        $set: setDoc,
        $setOnInsert: { created_at: now },
      },
      { upsert: true }
    );

    try {
      const posts = await col("posts");
      const now2 = new Date();
      const ruleId = doc.id;

      const disabling = !!existing?.enabled && !enabled;
      const autoToManual =
        String(existing?.mode || "").toLowerCase() === "auto" &&
        mode === "manual";

      if (disabling || autoToManual) {
        await posts.updateMany(
          {
            ...buildAiRecurrenceScope(loc),
            recurrence_rule_id: ruleId,
            provider_post_name: null,
            status: { $in: ["scheduled", "queued"] },
            scheduled_at: { $gte: now2 },
          },
          {
            $set: {
              status: "draft",
              scheduled_at: null,
              auto_publish_at: null,
              recurrence_mode: "manual",
              updated_at: now2,
            },
          }
        );
      }
    } catch (e) {
      console.error("[recurrence] cancel future scheduled posts failed", e?.message || e);
    }

    const saved = await rules.findOne(
      buildAiRecurrenceScope(loc),
      { projection: { _id: 0 } }
    );

    await auditSuccess(req, "recurrence.rule.upsert", {
      ...auditTarget,
      target_id: saved?.id || doc.id,
      metadata: { ...(auditTarget.metadata || {}), enabled, mode, frequency, count },
    });

    return sendSuccess(res, { data: { rule: saved }, message: "Recurrence rule saved" });
  } catch (e) {
    await auditFailure(req, "recurrence.rule.upsert", {
      ...auditTarget,
      metadata: { ...(auditTarget.metadata || {}), reason: e?.message || e?.code || "server_error" },
    });
    return toApiError(res, e);
  }
});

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
