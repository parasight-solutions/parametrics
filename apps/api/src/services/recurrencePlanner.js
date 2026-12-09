// apps/api/src/services/recurrencePlanner.js
import crypto from "crypto";
import { DateTime } from "luxon";
import { col } from "../lib/mongo.js";
import {
  requireAiRecurrenceLocationAccess,
  requireLocationAiProfile,
} from "./locationAiProfile.js";
import { buildRecurrencePostDocument, insertPlannedPost } from "./recurrencePlanning.js";
import { assertRecurrenceTimezone, isLocationTimezone, timezoneConfigurationRequired } from "./locationTimezone.js";
import { GOOGLE_DISCONNECTED, googleWorkFence, locationEpoch, scopedJobId } from "./googleConnection.js";

let genQ;

const LIMIT_UPSERTS_PER_RULE = 200;

const DEFAULT_HORIZON_DAYS = 1;
const GENERATION_DISPATCH_TIMEOUT_MS = 3_000;

function parseHHMM(hhmm) {
  const m = String(hhmm || "").match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]), mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function timesInWindow(dayLocal, count, winStartMin, winEndMin) {
  const span = Math.max(1, winEndMin - winStartMin);
  const c = Math.max(1, Number(count || 1));

  if (c === 1) {
    const mid = winStartMin + Math.floor(span / 2);
    return [dayLocal.set({ hour: Math.floor(mid / 60), minute: mid % 60, second: 0, millisecond: 0 })];
  }

  const step = span / (c - 1);
  const out = [];
  for (let i = 0; i < c; i++) {
    const t = Math.round(winStartMin + step * i);
    out.push(dayLocal.set({ hour: Math.floor(t / 60), minute: t % 60, second: 0, millisecond: 0 }));
  }
  return out;
}

export async function enqueueGenerate(postId, epoch = 0) {
  genQ ||= (await import("../lib/queues.js")).makeQueue("post-generate");
  // Use the same job ID as pending-draft recovery, including when a queue write completes late.
  await genQ.add("generate", { postId, ...(epoch && { connectionEpoch: epoch }) }, {
    jobId: scopedJobId(`gen_${postId}`, epoch),
    attempts: 5,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 2000,
    removeOnFail: 2000,
  });
}

export async function countConfirmedJobs(ids, enqueue, timeoutMs = GENERATION_DISPATCH_TIMEOUT_MS) {
  if (!ids.length) return 0;
  let queued = 0;
  let timer;
  try {
    await Promise.race([
      Promise.allSettled(ids.map(async (id) => {
        await enqueue(id);
        queued++;
      })),
      new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
    ]);
    return queued;
  } finally {
    clearTimeout(timer);
  }
}

let _indexesReady = false;

export async function ensurePlannerIndexesOnce() {
  if (_indexesReady) return;
  const posts = await col("posts");
  await posts.createIndex({ recurrence_rule_id: 1, created_at: -1 });
  await posts.createIndex({ location_id: 1, scheduled_at: 1 });
  await posts.createIndex({ ai_status: 1, updated_at: -1 });



  _indexesReady = true;
}

export async function planForRule(rule, dependencies = {}) {
  await (dependencies.ensureIndexes || ensurePlannerIndexesOnce)();

  const getCollection = dependencies.getCollection || col;
  const posts = await getCollection("posts");
  const rules = await getCollection("recurrence_rules");

  const tz = rule.timezone;
  const now = dependencies.now || new Date();
  const nowLocal = DateTime.fromJSDate(now).setZone(tz);

  const winStartMin = parseHHMM(rule.window_start || "10:00");
  const winEndMin = parseHHMM(rule.window_end || "18:00");

  const freq = String(rule.frequency || "weekly").toLowerCase();

  const horizonDays = Math.max(1, Math.min(30, Number(
    (dependencies.env || process.env).RECURRENCE_PLAN_HORIZON_DAYS || DEFAULT_HORIZON_DAYS
  )));
  const startLocal = nowLocal.startOf("day");
  const endLocal = startLocal.plus({ days: Number.isFinite(horizonDays) ? horizonDays : DEFAULT_HORIZON_DAYS });
  const endMs = endLocal.toMillis();

  const { location: loc } = await (dependencies.requireAccess || requireAiRecurrenceLocationAccess)({
    userId: rule.user_id, locationId: rule.location_id, provider: "google",
  });
  const scope = { id: rule.id, user_id: rule.user_id, location_id: rule.location_id };
  const rejectConfiguration = async (reason) => {
    await rules.updateOne(scope, { $set: { last_error: reason, updated_at: now } });
    return { planned: 0, reason };
  };

  if (!loc?.integration_id || !loc?.provider_account_name || !loc?.provider_location_name) {
    return rejectConfiguration("location_not_bound");
  }

  const count = Math.max(1, Math.min(30, Number(rule.count || 1)));
  if (!nowLocal.isValid || !Number.isInteger(count) || winStartMin === null || winEndMin === null ||
      winStartMin >= winEndMin || !["daily", "weekly", "monthly", "yearly"].includes(freq)) {
    return rejectConfiguration("recurrence_invalid_configuration");
  }

  let aiProfile;
  try {
    aiProfile = await requireLocationAiProfile(rule.user_id, rule.location_id, {
      profilesCollection: await getCollection("location_ai_profiles"),
    });
  } catch (error) {
    const reason = error?.code?.startsWith?.("location_ai_profile_") ? error.code : "recurrence_planning_failed";
    return rejectConfiguration(reason);
  }
  if (!isLocationTimezone(aiProfile.timezone)) throw timezoneConfigurationRequired();
  assertRecurrenceTimezone(rule, aiProfile.timezone);

  const occurrences = [];
  let elapsedSlots = 0;
  const cutoff = nowLocal.plus({ minutes: 2 }).toMillis();
  const startMs = startLocal.toMillis();
  const recordSlot = (tLocal, seq) => {
    const time = tLocal.toMillis();
    if (time < startMs || time >= endMs) return;
    if (time <= cutoff) elapsedSlots++;
    else occurrences.push({ tLocal, seq });
  };

  if (freq === "daily") {
    let d = nowLocal.startOf("day");
    while (d < endLocal && occurrences.length < LIMIT_UPSERTS_PER_RULE) {
      const ts = timesInWindow(d, count, winStartMin, winEndMin);
      for (let i = 0; i < ts.length && occurrences.length < LIMIT_UPSERTS_PER_RULE; i++) {
        recordSlot(ts[i], i + 1);
      }
      d = d.plus({ days: 1 });
    }
  } else if (freq === "weekly") {
    let weekStart = nowLocal.startOf("week");
    while (weekStart < endLocal && occurrences.length < LIMIT_UPSERTS_PER_RULE) {
      const base = Math.floor(count / 7);
      const rem = count % 7;

      for (let day = 0; day < 7 && occurrences.length < LIMIT_UPSERTS_PER_RULE; day++) {
        const c = base + (day < rem ? 1 : 0);
        if (c <= 0) continue;

        const dayLocal = weekStart.plus({ days: day }).startOf("day");
        if (dayLocal.toMillis() >= endMs) continue; // 🔒 skip days outside horizon
        const ts = timesInWindow(dayLocal, c, winStartMin, winEndMin);

        for (let i = 0; i < ts.length && occurrences.length < LIMIT_UPSERTS_PER_RULE; i++) {
          recordSlot(ts[i], `${weekStart.toISODate()}_${day}_${i + 1}`);
        }
      }

      weekStart = weekStart.plus({ weeks: 1 });
    }
  } else if (freq === "monthly") {
    let mStart = nowLocal.startOf("month");
    while (mStart < endLocal && occurrences.length < LIMIT_UPSERTS_PER_RULE) {
      const daysInMonth = mStart.daysInMonth;
      for (let i = 0; i < count && occurrences.length < LIMIT_UPSERTS_PER_RULE; i++) {
        const dayIndex = Math.min(daysInMonth, Math.floor((i * (daysInMonth - 1)) / Math.max(1, count - 1)) + 1);
        const dayLocal = mStart.set({ day: dayIndex }).startOf("day");
        const [tLocal] = timesInWindow(dayLocal, 1, winStartMin, winEndMin);
        recordSlot(tLocal, `${mStart.toFormat("yyyy-LL")}_${i + 1}`);
      }
      mStart = mStart.plus({ months: 1 });
    }
  } else if (freq === "yearly") {
    const start = nowLocal.startOf("month");
    for (let i = 0; i < count && occurrences.length < LIMIT_UPSERTS_PER_RULE; i++) {
      const monthOffset = Math.floor((i * 11) / Math.max(1, count - 1));
      const m = start.plus({ months: monthOffset }).startOf("month");
      const day = Math.min(15, m.daysInMonth);
      const dayLocal = m.set({ day }).startOf("day");
      const [tLocal] = timesInWindow(dayLocal, 1, winStartMin, winEndMin);
      recordSlot(tLocal, `${m.toFormat("yyyy-LL")}_${i + 1}`);
    }
  }

  const createFence = dependencies.createFence ?? (getCollection === col ? googleWorkFence : null);
  const fence = createFence?.(loc);
  const insertedIds = [];
  let alreadyPlanned = 0;
  let failedSlots = 0;

  for (const occ of occurrences) {
    const tLocal = occ.tLocal;
    const tUtc = tLocal.toUTC();
    const localYmd = tLocal.toFormat("yyyy-LL-dd");
    const recurrenceKey = `${rule.id}:${localYmd}:${occ.seq}`;

    const doc = buildRecurrencePostDocument({
      id: crypto.randomUUID(),
      rule,
      location: loc,
      plannedFor: tUtc.toJSDate(),
      recurrenceKey,
      legacyOrganizationId: null,
      aiProfile,
      now,
    });

    try {
      const inserted = fence ? await fence.commit(async (session) => {
        const active = await rules.findOne({ ...scope, enabled: true, schedule_revision: null }, { session });
        return active ? insertPlannedPost(posts, doc, session) : null;
      }) : await insertPlannedPost(posts, doc);
      if (inserted === null) break;
      if (inserted) insertedIds.push(doc.id);
      else alreadyPlanned++;
    } catch (e) {
      if (e?.code === GOOGLE_DISCONNECTED) throw e;
      if (e?.code === 11000 && (e.keyPattern?.recurrence_key === 1 || e.keyValue?.recurrence_key === recurrenceKey)) {
        alreadyPlanned++;
      } else {
        failedSlots++;
        (dependencies.logger || console).error("[recurrence] slot insert failed", { ruleId: rule.id, code: e?.code });
      }
    }
  }

  const planned = insertedIds.length;
  const enqueue = dependencies.enqueue || enqueueGenerate;
  const queued = await countConfirmedJobs(
    insertedIds, async (id) => {
      await fence?.check();
      if (locationEpoch(loc)) return enqueue(id, locationEpoch(loc));
      return enqueue(id);
    },
    dependencies.dispatchTimeoutMs ?? GENERATION_DISPATCH_TIMEOUT_MS,
  );
  const pendingGeneration = planned - queued;
  if (pendingGeneration) {
    (dependencies.logger || console).warn("[recurrence] generation dispatch unconfirmed", { ruleId: rule.id, pendingGeneration });
  }
  let reason;
  if (failedSlots) reason = "recurrence_planning_failed";
  else if (pendingGeneration) reason = "recurrence_generation_pending";
  else if (planned) reason = "recurrence_planned";
  else if (alreadyPlanned) reason = "recurrence_slots_already_planned";
  else if (elapsedSlots) reason = "recurrence_no_future_slots";
  else reason = "recurrence_no_slots_in_horizon";

  const update = { last_planned_at: now, updated_at: now };
  // A no-op cannot confirm that a previous database or dispatch problem was resolved.
  if (failedSlots || pendingGeneration) update.last_error = reason;
  else if (planned) update.last_error = null;
  try {
    await rules.updateOne(scope, { $set: update });
  } catch (e) {
    (dependencies.logger || console).error("[recurrence] failed to record planning result", { ruleId: rule.id, code: e?.code });
    if (!planned) throw e;
    reason = "recurrence_planning_failed";
  }
  return { planned, reason, eligibleSlots: occurrences.length, alreadyPlanned, elapsedSlots, failedSlots, queued, pendingGeneration };
}
