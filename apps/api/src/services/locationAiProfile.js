import { col } from "../lib/mongo.js";
import { buildUserLocationScopeFilter, requireUserLocationAccess } from "./ownership.js";

export const LOCATION_AI_PROFILE_SCHEMA_VERSION = 1;

function clean(value, max = 1000) {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > max ? text.slice(0, max) : text;
}

function profileError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function copyObject(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? structuredClone(value)
    : {};
}

function copyStrings(value) {
  return Array.isArray(value)
    ? value.map((item) => clean(item, 200)).filter(Boolean)
    : [];
}


export function buildLocationAiProfileFromOrganization({ userId, locationId, organization, now = new Date() }) {
  const uid = clean(userId, 200);
  const lid = clean(locationId, 200);
  const orgId = clean(organization?.id, 200);
  if (!uid || !lid || !orgId) {
    throw profileError(409, "location_ai_profile_source_invalid", "profile ownership and source organization are required");
  }
  return {
    user_id: uid,
    location_id: lid,
    schema_version: LOCATION_AI_PROFILE_SCHEMA_VERSION,
    name: clean(organization.name, 200),
    website: clean(organization.website, 300),
    industry: clean(organization.industry, 120),
    description: clean(organization.description, 2000),
    timezone: clean(organization.timezone, 100) || null,
    language_code: clean(organization.language_code, 20) || clean(organization.onboarding?.language, 20) || "en",
    brand: copyObject(organization.brand),
    brand_voice: typeof organization.brand_voice === "string"
      ? clean(organization.brand_voice) : organization.brand_voice ? copyObject(organization.brand_voice) : null,
    keywords: copyStrings(organization.keywords?.length ? organization.keywords : organization.onboarding?.keywords),
    onboarding: copyObject(organization.onboarding),
    migration_provenance: {
      source: "organization",
      source_organization_id: orgId,
      migrated_at: now,
    },
    created_at: now,
    updated_at: now,
  };
}

export async function requireLocationAiProfile(userId, locationId, options = {}) {
  const uid = clean(userId, 200);
  const lid = clean(locationId, 200);
  if (!uid || !lid) throw profileError(400, "bad_request", "user and location are required");
  const profiles = options.profilesCollection || await col("location_ai_profiles");
  let rows;
  if (typeof profiles.find === "function") {
    rows = await profiles.find({ user_id: uid, location_id: lid }).limit(2).toArray();
  } else {
    const row = await profiles.findOne({ user_id: uid, location_id: lid });
    rows = row ? [row] : [];
  }
  if (rows.length > 1) {
    throw profileError(409, "location_ai_profile_ambiguous", "multiple AI profiles match this location");
  }
  if (!rows.length) {
    throw profileError(409, "location_ai_profile_missing", "location AI profile is required");
  }
  if (Number(rows[0].schema_version) !== LOCATION_AI_PROFILE_SCHEMA_VERSION) {
    throw profileError(409, "location_ai_profile_version_unsupported", "location AI profile version is unsupported");
  }
  return rows[0];
}

export async function requireAiRecurrenceLocationAccess(params = {}, dependencies = {}) {
  const requireUserAccess = dependencies.requireUserAccess || requireUserLocationAccess;
  const location = await requireUserAccess(params.userId, params.locationId, {
    ...(dependencies.userAccessOptions || {}),
    provider: params.provider || "google",
    requireProviderBinding: true,
    requireCanonicalSelection: true,
    ...(params.background && { backgroundGoogleWork: true }),
  });
  return { location, membership: null, authorizationMode: "user_location" };
}

export function buildAiRecurrenceScope(location, extra = {}) {
  return buildUserLocationScopeFilter(location, extra);
}
