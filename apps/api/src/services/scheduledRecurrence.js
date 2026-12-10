import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { col } from "../lib/mongo.js";
import { fenceGoogleWrites, GOOGLE_DISCONNECTED, backgroundGoogleWorkFence, locationEpoch } from "./googleConnection.js";
import { requireAiRecurrenceLocationAccess } from "./locationAiProfile.js";
import { assertRecurrenceTimezone, requireLocationTimezone } from "./locationTimezone.js";
import { buildRecurrencePostDocument, insertPlannedPost } from "./recurrencePlanning.js";
import { countConfirmedJobs, enqueueGenerate } from "./recurrencePlanner.js";
import { recurrenceDay, recurrenceSlots, recurrenceStatus, RECURRENCE_LATE_MS } from "./recurrenceSchedule.js";

const ruleScope = (rule) => ({ user_id: rule.user_id, location_id: rule.location_id });
const slotKey = (rule, slot) => `${rule.id}:v${rule.schedule_revision}:${slot.plannedFor.toISOString()}`;

export async function activeRecurrenceForPost(post, now, rules, readTimezone = rules ? null : requireLocationTimezone) {
  const rule = await (rules || await col("recurrence_rules")).findOne({
    ...ruleScope(post),
    id: post.recurrence_rule_id,
    schedule_revision: post.recurrence_revision,
    enabled: true,
  });
  if (!rule || recurrenceStatus(rule, now) !== "active") return null;
  if (!await matchesTimezone(post, rule, readTimezone)) return null;
  const planned = new Date(post.planned_for);
  const date = recurrenceDay(planned, rule);
  if (!date || date < rule.start_date || date > rule.end_date ||
      (rule.mode === "auto" && now.getTime() > planned.getTime() + RECURRENCE_LATE_MS)) return null;
  return rule;
}

async function matchesTimezone(post, rule, readTimezone) {
  if (!readTimezone) return true;
  try {
    const timezone = await readTimezone({ user_id: post.user_id, id: post.location_id });
    return rule?.timezone === timezone && (!post.recurrence_timezone || post.recurrence_timezone === timezone);
  } catch (error) {
    if (error.code === "timezone_configuration_required") return false;
    throw error;
  }
}

export async function recurrenceWorkIsCurrent(post, now, rules, readTimezone = rules ? null : requireLocationTimezone) {
  if (!post.recurrence_rule_id || post.recurrence_user_edited_at) return true;
  if (post.recurrence_superseded_at) return false;
  if (post.recurrence_revision) return Boolean(await activeRecurrenceForPost(post, now, rules, readTimezone));
  const rule = await (rules || await col("recurrence_rules")).findOne({
    ...ruleScope(post), id: post.recurrence_rule_id,
  });
  // Unversioned legacy work remains eligible until the owner replaces or disables its rule.
  return await matchesTimezone(post, rule, readTimezone) &&
    (!rule || (rule.enabled && !rule.schedule_revision && !rule.start_date && !rule.end_date));
}

export async function checkRecurringPublication(posts, post, now, rules) {
  if (!post.recurrence_rule_id || post.recurrence_user_edited_at) return true;
  const current = await recurrenceWorkIsCurrent(post, now, rules);
  if (current && !post.recurrence_revision) return true;
  const plannedFor = new Date(post.planned_for).getTime();
  if (current && post.recurrence_mode === "auto" && post.ai_status === "done" &&
      Number.isFinite(plannedFor) && plannedFor === new Date(post.scheduled_at).getTime() &&
      typeof post.summary === "string" && post.summary.trim() && post.summary.trim() !== "(Generating content...)") {
    return now.getTime() >= plannedFor;
  }
  await posts.updateOne({
    id: post.id, ...ruleScope(post), status: post.status, recurrence_user_edited_at: null,
    recurrence_revision: post.recurrence_revision ?? null,
    publish_dispatch: null, paused_reason: { $ne: "google_publish_uncertain" },
    ...(post.publish_attempt_id ? { publish_attempt_id: post.publish_attempt_id } : {}),
  }, { $set: { ...supersededRecurrencePatch(now), publish_attempt_id: null, provider_error: "recurrence_slot_inactive" } });
  return false;
}

export function supersededRecurrencePatch(now) {
  return {
    status: "draft", scheduled_at: null, auto_publish_at: null, recurrence_superseded_at: now,
    updated_at: now, ai_generation_attempt_id: null,
  };
}

export async function supersedeOldRecurrencePosts(posts, rule, now, { session, futureOnly = false } = {}) {
  const filter = {
    ...ruleScope(rule), recurrence_rule_id: rule.id,
    $or: [{ recurrence_revision: { $lt: rule.schedule_revision } }, { recurrence_revision: null }],
    recurrence_user_edited_at: null, recurrence_superseded_at: null,
    provider_post_name: null,
    publish_dispatch: null,
    paused_reason: { $ne: "google_publish_uncertain" },
    status: { $in: futureOnly ? ["draft", "scheduled", "queued", "retrying"] : ["draft", "scheduled", "queued", "retrying", "failed"] },
    ...(futureOnly && { planned_for: { $gt: now } }),
  };
  const patch = supersededRecurrencePatch(now);
  await posts.updateMany({ ...filter, ai_status: { $in: ["pending", "working"] } },
    { $set: { ...patch, ai_status: "error", ai_error: "recurrence_slot_inactive" } }, { session });
  await posts.updateMany(filter, { $set: patch }, { session });
}

export async function previewRecurrence(rule, posts, now) {
  const status = recurrenceStatus(rule, now);
  const result = { status, revision: rule?.schedule_revision ?? null, timezone: rule?.timezone ?? null,
    today: { scheduledCount: 0, generatedCount: 0, slots: [] }, nextSlot: null, upcoming: [] };
  if (status !== "active") return result;
  const today = recurrenceDay(now, rule);
  const startOfToday = DateTime.fromJSDate(now, { zone: rule.timezone }).startOf("day").toJSDate();
  const slots = [];
  const groups = new Map();
  for (const slot of recurrenceSlots(rule, { from: startOfToday })) {
    if (slot.plannedFor > now) {
      if (!groups.has(slot.date) && groups.size === 5) break;
      groups.set(slot.date, (groups.get(slot.date) || 0) + 1);
      result.nextSlot ||= { plannedFor: slot.plannedFor };
    }
    if (slot.date === today) slots.push(slot);
  }
  if (slots.length) {
    const keys = slots.map((slot) => slotKey(rule, slot));
    const rows = await posts.find({
      ...ruleScope(rule), recurrence_rule_id: rule.id, planned_for: { $in: slots.map(({ plannedFor }) => plannedFor) },
      $or: [{ recurrence_key: { $in: keys } }, { status: { $in: ["publishing", "published"] } }, { recurrence_user_edited_at: { $ne: null } }],
    }, { projection: { planned_for: 1, status: 1, ai_status: 1, recurrence_superseded_at: 1 } }).toArray();
    const byTime = new Map();
    for (const row of rows) {
      const time = new Date(row.planned_for).getTime();
      if (!byTime.has(time) || ["publishing", "published"].includes(row.status)) byTime.set(time, row);
    }
    result.today.scheduledCount = slots.length;
    result.today.slots = slots.map(({ plannedFor }) => {
      const row = byTime.get(plannedFor.getTime());
      if (row?.ai_status === "done" || row?.status === "published") result.today.generatedCount++;
      const state = row?.ai_status === "error" || row?.status === "failed" || row?.recurrence_superseded_at ? "needs_attention"
        : row?.ai_status === "done" || ["publishing", "published"].includes(row?.status) ? row.status
          : row ? "generation_pending" : plannedFor <= now ? "missed" : "calculated";
      return { plannedFor, state };
    });
  }
  result.upcoming = [...groups].map(([date, count]) => ({ date, count }));
  return result;
}

export async function materializeRecurrenceSlots({
  rule, location, slots, now, rules, posts, enqueue = enqueueGenerate, createFence,
}) {
  const counts = { created: 0, queued: 0, alreadyGenerated: 0, alreadyQueued: 0, failed: 0, pending: 0 };
  const jobs = [];
  const fence = createFence?.(location);
  const scope = { ...ruleScope(rule), recurrence_rule_id: rule.id };
  const activeScope = { ...ruleScope(rule), id: rule.id, schedule_revision: rule.schedule_revision, enabled: true };
  if (!slots.length) return counts;
  if (!await rules.findOne(activeScope)) return counts;
  const existing = await posts.find({ ...scope, planned_for: { $in: slots.map(({ plannedFor }) => plannedFor) },
    $or: [
      { recurrence_revision: rule.schedule_revision },
      { status: { $in: ["published", "publishing"] } },
      { recurrence_user_edited_at: { $ne: null } },
    ] }).toArray();
  const byTime = new Map(existing.map((post) => [new Date(post.planned_for).getTime(), post]));
  for (const slot of slots) {
    const prior = byTime.get(slot.plannedFor.getTime());
    if (prior) {
      if (prior.ai_status === "error" || prior.status === "failed") counts.failed++;
      else if (prior.ai_status === "done" || prior.recurrence_user_edited_at || ["published", "publishing"].includes(prior.status)) counts.alreadyGenerated++;
      else if (prior.ai_status === "pending" && !prior.paused_reason) jobs.push(prior.id);
      else counts.alreadyQueued++;
      continue;
    }
    const key = slotKey(rule, slot);
    const post = {
      ...buildRecurrencePostDocument({ id: randomUUID(), rule, location, plannedFor: slot.plannedFor, recurrenceKey: key, now }),
      recurrence_revision: rule.schedule_revision,
      recurrence_timezone: rule.timezone,
      recurrence_instructions: rule.template_summary,
    };
    try {
      const insert = async (session) => {
        if (!await rules.findOne(activeScope, { session })) return null;
        return insertPlannedPost(posts, post, session);
      };
      const inserted = fence ? await fence.commit(insert) : await insert();
      if (inserted === null) break;
      if (inserted) {
        counts.created++;
        jobs.push(post.id);
      } else counts.alreadyQueued++;
    } catch (error) {
      if (error?.code === GOOGLE_DISCONNECTED) throw error;
      if (error?.code === 11000 && (error.keyPattern?.recurrence_key || error.keyValue?.recurrence_key === key)) counts.alreadyQueued++;
      else {
        counts.failed++;
        console.error("[recurrence] failed to materialize slot", { ruleId: rule.id, code: error?.code });
        counts.writeFailures = (counts.writeFailures || 0) + 1;
      }
    }
  }
  if (!await rules.findOne(activeScope)) {
    await fenceGoogleWrites(posts, fence).updateMany({ ...scope, recurrence_revision: rule.schedule_revision, id: { $in: jobs },
      status: "draft", recurrence_user_edited_at: null },
    { $set: { ...supersededRecurrencePatch(now), ai_status: "error", ai_error: "recurrence_slot_inactive" } });
    return { ...counts, failed: counts.failed + jobs.length };
  }
  counts.queued = await countConfirmedJobs(jobs, async (id) => {
    await fence?.check();
    if (locationEpoch(location)) return enqueue(id, locationEpoch(location));
    return enqueue(id);
  });
  counts.pending = jobs.length - counts.queued;
  return counts;
}

export async function tickScheduledRecurrence({
  now = new Date(), getCollection = col, requireAccess = requireAiRecurrenceLocationAccess,
  enqueue, env = process.env, logger = console, createFence = getCollection === col ? backgroundGoogleWorkFence : undefined,
  readTimezone = getCollection === col ? requireLocationTimezone : null,
} = {}) {
  const value = Number(env.RECURRENCE_GENERATION_LEAD_MINUTES || 30);
  const lead = Number.isFinite(value) ? Math.max(5, Math.min(180, value)) : 30;
  const until = new Date(now.getTime() + lead * 60_000);
  const rules = await getCollection("recurrence_rules");
  const posts = await getCollection("posts");
  const due = await rules.find({ enabled: true, next_slot_at: { $type: "date", $lte: until } })
    .sort({ next_slot_at: 1, _id: 1 }).limit(50).toArray();
  for (const rule of due) {
    const scope = { ...ruleScope(rule), schedule_revision: rule.schedule_revision, next_slot_at: rule.next_slot_at, enabled: true };
    if (recurrenceStatus(rule, now) !== "active") {
      await rules.updateOne(scope, { $set: { next_slot_at: null } });
      continue;
    }
    try {
      const slots = [];
      let next = null;
      let lastError = null;
      for (const slot of recurrenceSlots(rule, { from: now })) {
        if (slot.plannedFor > until) { next = slot.plannedFor; break; }
        if (slot.plannedFor > now) slots.push(slot);
      }
      if (slots.length) {
        const { location } = await requireAccess({ userId: rule.user_id, locationId: rule.location_id, provider: "google", background: true });
        if (readTimezone) assertRecurrenceTimezone(rule, await readTimezone(location));
        const counts = await materializeRecurrenceSlots({ rule, location, slots, now, rules, posts, enqueue, createFence });
        if (counts.writeFailures) throw Object.assign(new Error("Some recurrence slots could not be saved"), { code: "recurrence_slot_write_failed" });
        if (counts.pending) lastError = "recurrence_generation_pending";
      }
      await rules.updateOne(scope, { $set: { next_slot_at: next, last_error: lastError } });
    } catch (error) {
      // Advance past invalid bindings for this window. A disconnected location
      // must not hold the front of the scheduler's bounded batch indefinitely.
      const retryAt = new Date(now.getTime() + (lead + 1) * 60_000);
      await rules.updateOne(scope, { $set: { next_slot_at: retryAt, last_error: error?.code || "recurrence_planning_failed" } });
      logger.warn("[recurrence] scheduler could not materialize slots", { ruleId: rule.id, code: error?.code });
    }
  }
  return due.length;
}
