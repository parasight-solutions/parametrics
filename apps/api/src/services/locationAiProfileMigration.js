import { createHash } from "node:crypto";

import { buildLocationAiProfileFromOrganization } from "./locationAiProfile.js";

function clean(value, max = 500) {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length <= max ? text : "";
}

function migrationError(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status });
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  if (value instanceof Date) return value.toISOString();
  return value;
}

function checksum(value) {
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

async function rows(collection, query) {
  let cursor = collection.find(query);
  if (cursor.project) cursor = cursor.project({ _id: 0 });
  if (cursor.sort) cursor = cursor.sort({ user_id: 1, id: 1, location_id: 1 });
  return cursor.toArray();
}

function targetQuery(input = {}) {
  const userId = clean(input.userId, 200);
  const locationId = clean(input.locationId, 200);
  if (!userId) throw migrationError("location_ai_profile_target_required", "userId is required", 400);
  return { query: { user_id: userId, ...(locationId ? { id: locationId } : {}) }, userId, locationId: locationId || null };
}

function profileConfig(profile) {
  const { created_at, updated_at, migration_provenance, ...config } = profile;
  return config;
}

async function inspectMigration(input, dependencies = {}) {
  const { db } = dependencies;
  if (!db?.collection) throw migrationError("location_ai_profile_migration_dependencies_invalid", "database is required", 500);
  const target = targetQuery(input);
  const locations = await rows(db.collection("locations"), target.query);
  const entries = [];
  const snapshots = new Map();
  const locationCounts = new Map();
  for (const location of locations) {
    locationCounts.set(location.id, (locationCounts.get(location.id) || 0) + 1);
  }

  for (const location of locations) {
    const userId = clean(location.user_id, 200);
    const locationId = clean(location.id, 200);
    const [maps, existing] = await Promise.all([
      rows(db.collection("location_org_map"), { user_id: userId, location_id: locationId }),
      rows(db.collection("location_ai_profiles"), { user_id: userId, location_id: locationId }),
    ]);
    const candidateIds = [...new Set([location, ...maps]
      .flatMap((row) => [row.organization_id, row.org_id])
      .map((value) => clean(value, 200)).filter(Boolean))].sort();
    let status = "eligible";
    let sourceOrganizationId = candidateIds[0] || null;
    let sourceProfile = null;

    if (userId !== target.userId || userId !== location.user_id || !locationId || locationId !== location.id) status = "ownership_incomplete";
    else if (locationCounts.get(location.id) > 1) status = "location_ambiguous";
    else if (existing.length > 1) status = "profile_ambiguous";
    else if (existing.length === 1) status = "already_present";
    else if (!candidateIds.length) status = "source_missing";
    else if (candidateIds.length > 1 || maps.length > 1) status = "source_ambiguous";
    else {
      const organizations = await rows(db.collection("orgs"), { id: sourceOrganizationId, user_id: userId });
      if (!organizations.length) status = "source_missing";
      else if (organizations.length > 1) status = "source_ambiguous";
      else {
        const snapshot = buildLocationAiProfileFromOrganization({
          userId, locationId, organization: organizations[0], now: dependencies.now || new Date(),
        });
        snapshots.set(locationId, snapshot);
        sourceProfile = profileConfig(snapshot);
      }
    }

    entries.push({
      userId,
      locationId,
      status,
      sourceOrganizationId,
      sourceFingerprint: sourceProfile ? checksum(sourceProfile) : null,
      existingFingerprint: existing.length === 1 ? checksum(profileConfig(existing[0])) : null,
    });
  }
  if (!entries.length) entries.push({
    userId: target.userId, locationId: target.locationId, status: "location_missing_or_foreign",
  });

  entries.sort((a, b) => `${a.userId}:${a.locationId}`.localeCompare(`${b.userId}:${b.locationId}`));
  const manifest = {
    schemaVersion: 1,
    mode: "location_ai_profiles_from_organizations",
    target: { userId: target.userId, locationId: target.locationId },
    entries,
    summary: {
      eligible: entries.filter((entry) => entry.status === "eligible").length,
      alreadyPresent: entries.filter((entry) => entry.status === "already_present").length,
      blocked: entries.filter((entry) => !["eligible", "already_present"].includes(entry.status)).length,
    },
  };
  return { manifest, checksum: checksum(manifest), snapshots };
}

export async function buildLocationAiProfileMigrationManifest(input, dependencies) {
  const { manifest, checksum } = await inspectMigration(input, dependencies);
  return { manifest, checksum };
}

export async function applyLocationAiProfileMigration(input, expectedChecksum, dependencies = {}) {
  if (!/^[a-f0-9]{64}$/.test(clean(expectedChecksum, 64))) {
    throw migrationError("location_ai_profile_manifest_required", "reviewed manifest checksum is required", 400);
  }
  const current = await inspectMigration(input, dependencies);
  if (current.checksum !== expectedChecksum) {
    throw migrationError("location_ai_profile_manifest_stale", "migration state changed after dry-run review");
  }
  if (current.manifest.summary.blocked) {
    throw migrationError("location_ai_profile_migration_blocked", "migration contains unresolved profile sources");
  }

  const profiles = dependencies.db.collection("location_ai_profiles");
  if (current.snapshots.size && typeof profiles.listIndexes === "function") {
    const indexes = await profiles.listIndexes().toArray();
    if (!indexes.some(({ key, unique, sparse, partialFilterExpression }) =>
      unique && !sparse && !partialFilterExpression
      && Object.keys(key).length === 2 && key.user_id === 1 && key.location_id === 1)) {
      throw migrationError("location_ai_profile_index_required", "initialize the unique profile index before apply");
    }
  }
  const summary = { inserted: 0, alreadyPresent: 0, conflicts: 0 };
  for (const entry of current.manifest.entries) {
    if (entry.status === "already_present") {
      summary.alreadyPresent += 1;
      continue;
    }
    const profile = current.snapshots.get(entry.locationId);
    try {
      const result = await profiles.updateOne(
        { user_id: entry.userId, location_id: entry.locationId },
        { $setOnInsert: profile },
        { upsert: true },
      );
      if (result.upsertedCount === 1) summary.inserted += 1;
      else summary.alreadyPresent += 1;
    } catch (error) {
      if (Number(error?.code) === 11000) summary.alreadyPresent += 1;
      else throw error;
    }
  }
  return { status: summary.inserted ? "applied" : "already_migrated", checksum: current.checksum, summary };
}
