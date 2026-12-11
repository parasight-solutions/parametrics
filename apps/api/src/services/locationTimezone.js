import { DateTime } from "luxon";
import { col } from "../lib/mongo.js";
import { LOCATION_AI_PROFILE_SCHEMA_VERSION } from "./locationAiProfile.js";

export function isLocationTimezone(value) {
  if (typeof value !== "string" || (value !== "UTC" && !/^[A-Za-z][\w+-]*(?:\/[\w+-]+)+$/.test(value))) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function timezoneConfigurationRequired() {
  return Object.assign(new Error("Set a valid timezone in the Location AI Profile."), {
    status: 409, code: "timezone_configuration_required",
  });
}

export function assertRecurrenceTimezone(rule, timezone) {
  if (rule && rule.timezone !== timezone) {
    throw Object.assign(new Error("Save the recurrence rule again to use the Location AI Profile timezone."), {
      status: 409, code: "recurrence_timezone_mismatch",
    });
  }
}

export async function requireLocationTimezone(location, { collection = col, session } = {}) {
  const profiles = await collection("location_ai_profiles");
  const profile = await profiles.findOne({
    user_id: location.user_id, location_id: location.id, schema_version: LOCATION_AI_PROFILE_SCHEMA_VERSION,
  }, { session, projection: { timezone: 1 } });
  if (!isLocationTimezone(profile?.timezone)) throw timezoneConfigurationRequired();
  return profile.timezone;
}

export async function groupLocationsByTimezone(userId, locationIds, { collection = col } = {}) {
  const groups = new Map();
  if (!locationIds.length) return groups;
  const profiles = await collection("location_ai_profiles");
  const rows = await profiles.find({
    user_id: userId,
    location_id: { $in: locationIds },
    schema_version: LOCATION_AI_PROFILE_SCHEMA_VERSION,
  }, { projection: { location_id: 1, timezone: 1 } }).toArray();
  const zones = new Map(rows.map(({ location_id, timezone }) => [location_id, timezone]));
  for (const id of locationIds) {
    const timezone = zones.get(id);
    if (!isLocationTimezone(timezone)) throw timezoneConfigurationRequired();
    if (!groups.has(timezone)) groups.set(timezone, []);
    groups.get(timezone).push(id);
  }
  return groups;
}

export async function assertScheduleTimezone(location, timezone, session) {
  if (timezone !== undefined && timezone !== await requireLocationTimezone(location, { session })) {
    throw Object.assign(new Error("The location timezone changed. Reload the post form and choose the time again."), {
      status: 409, code: "location_timezone_changed",
    });
  }
}

// Reuse UTC midnight as a calendar-date representation only, after getting the local date.
export function locationCalendarDate(now, timezone) {
  return new Date(`${DateTime.fromJSDate(now, { zone: timezone }).toISODate()}T00:00:00Z`);
}
