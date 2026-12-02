import { createHash } from "node:crypto";

import { saveGoogleSelection } from "./googleSelection.js";

const VERSION = 1;
const ACCOUNT_PATTERN = /^accounts\/\d+$/;
const LOCATION_PATTERN = /^locations\/\d+$/;

function migrationError(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status });
}

function clean(value, max = 500) {
  const text = String(value ?? "").trim();
  return text && text.length <= max ? text : "";
}

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])]));
  }
  if (value instanceof Date) return value.toISOString();
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalValue(value));
}

export function checksumManifest(manifest) {
  return createHash("sha256").update(canonicalJson(manifest)).digest("hex");
}

function fingerprint(value) {
  const text = clean(value, 1000);
  return text ? createHash("sha256").update(text).digest("hex").slice(0, 16) : null;
}

function normalizeTarget(input = {}) {
  const target = {
    userId: clean(input.userId, 200),
    locationId: clean(input.locationId, 200),
    integrationId: clean(input.integrationId, 200),
    providerAccountName: clean(input.providerAccountName, 300),
    providerLocationName: clean(input.providerLocationName, 300),
  };
  if (!target.userId || !target.locationId || !target.integrationId || !ACCOUNT_PATTERN.test(target.providerAccountName) ||
      !LOCATION_PATTERN.test(target.providerLocationName)) {
    throw migrationError("migration_target_invalid", "user, location, integration, accounts/<id>, and locations/<id> target are required", 400);
  }
  return target;
}

async function rows(collection, filter, projection) {
  let cursor = collection.find(filter);
  if (cursor.project) cursor = cursor.project(projection);
  if (cursor.sort) cursor = cursor.sort({ id: 1, _id: 1 });
  return cursor.toArray();
}

async function count(collection, filter) {
  return collection.countDocuments(filter);
}

function selectionTargetMatches(selection, target, integration) {
  return Boolean(selection &&
    clean(selection.integration_id, 200) === target.integrationId &&
    clean(selection.provider_account_name, 300) === target.providerAccountName &&
    clean(selection.provider_subject, 300) === clean(integration?.provider_subject, 300));
}

function selectionIsValidated(selection) {
  if (!selection?.validated_at) return false;
  const value = selection.validated_at instanceof Date ? selection.validated_at : new Date(selection.validated_at);
  return !Number.isNaN(value.getTime());
}

function exactSelection(selection, target, integration) {
  return selectionTargetMatches(selection, target, integration) && selectionIsValidated(selection);
}

async function preservationCounts(db, target) {
  const locationScope = { user_id: target.userId, location_id: target.locationId };
  const reportScope = { location_id: target.locationId, $or: [
    { user_id: target.userId },
    { requested_by_user_id: target.userId },
  ] };
  const entries = await Promise.all([
    ["posts", count(db.collection("posts"), locationScope)],
    ["reviews", count(db.collection("reviews"), locationScope)],
    ["recurrenceRules", count(db.collection("recurrence_rules"), locationScope)],
    ["reports", count(db.collection("reports"), locationScope)],
    ["reportRuns", count(db.collection("report_runs"), reportScope)],
    ["deletionTombstones", count(db.collection("post_deletion_tombstones"), locationScope)],
  ].map(async ([name, promise]) => [name, await promise]));
  return Object.fromEntries(entries);
}

export async function buildLocationFirstPhase2Manifest(input, dependencies = {}) {
  const target = normalizeTarget(input);
  const { db, verifyGoogleAccess } = dependencies;
  if (!db?.collection || typeof verifyGoogleAccess !== "function") {
    throw migrationError("migration_dependencies_invalid", "database and read-only Google verifier are required", 500);
  }

  const blockers = [];
  const user = await db.collection("users").findOne({ id: target.userId });
  if (!user) blockers.push({ code: "user_missing" });
  const locationRows = await rows(db.collection("locations"), { id: target.locationId }, {
    _id: 0, id: 1, user_id: 1, provider: 1, integration_id: 1,
    provider_account_name: 1, provider_location_name: 1,
    organization_id: 1, client_id: 1,
  });
  const ownedLocations = locationRows.filter((row) => clean(row.user_id, 200) === target.userId);
  if (!locationRows.length) blockers.push({ code: "location_missing" });
  else if (!ownedLocations.length) blockers.push({ code: "foreign_location" });
  else if (ownedLocations.length > 1) blockers.push({ code: "ambiguous_location" });
  const location = ownedLocations.length === 1 ? ownedLocations[0] : null;

  const integration = await db.collection("integrations").findOne({
    id: target.integrationId,
    user_id: target.userId,
    provider: "google",
  });
  if (!integration) blockers.push({ code: "integration_missing_or_foreign" });
  else {
    if (integration.active === false || integration.needs_reauth === true || !clean(integration.provider_subject, 300)) {
      blockers.push({ code: "integration_unusable" });
    }
  }

  if (location) {
    if (clean(location.provider, 50) !== "google") blockers.push({ code: "provider_mismatch" });
    if (clean(location.integration_id, 200) !== target.integrationId) blockers.push({ code: "integration_mismatch" });
    if (clean(location.provider_account_name, 300) !== target.providerAccountName) blockers.push({ code: "account_mismatch" });
    if (clean(location.provider_location_name, 300) !== target.providerLocationName) blockers.push({ code: "provider_location_mismatch" });
  }

  const selection = await db.collection("google_user_preferences").findOne({ user_id: target.userId });
  const selectionVersion = Number(selection?.version);
  if (selection && (!Number.isSafeInteger(selectionVersion) || selectionVersion < 1)) {
    blockers.push({ code: "selection_version_invalid" });
  } else if (selection && integration && !selectionTargetMatches(selection, target, integration)) {
    blockers.push({ code: "selection_conflict" });
  }

  let googleVerification = { status: "blocked", code: "local_preconditions_failed" };
  if (location && integration && !blockers.some((item) => item.code !== "selection_conflict")) {
    try {
      const verification = await verifyGoogleAccess({
        integration,
        providerAccountName: target.providerAccountName,
        providerLocationName: clean(location.provider_location_name, 300),
      });
      googleVerification = {
        status: verification?.status === "verified" && verification?.accountAccessible === true && verification?.locationAccessible === true
          ? "verified" : "blocked",
        code: clean(verification?.code, 100) || null,
        accountAccessible: verification?.accountAccessible === true,
        locationAccessible: verification?.locationAccessible === true,
      };
    } catch (error) {
      googleVerification = { status: "blocked", code: clean(error?.code, 100) || "google_verification_failed" };
    }
    if (googleVerification.status !== "verified") blockers.push({ code: "google_verification_blocked", reason: googleVerification.code });
  }

  const integrations = await rows(db.collection("integrations"), { user_id: target.userId, provider: "google" }, {
    _id: 0, id: 1, provider_subject: 1, active: 1, needs_reauth: 1,
  });
  const historicalIntegrationIds = integrations
    .map((item) => clean(item.id, 200))
    .filter((id) => id && id !== target.integrationId)
    .sort();
  const preservation = await preservationCounts(db, target);
  const alreadyMigrated = blockers.length === 0 && exactSelection(selection, target, integration);
  const classification = blockers.length ? "blocked" : (alreadyMigrated ? "already_migrated" : "eligible");
  const manifest = {
    schemaVersion: VERSION,
    mode: "phase2_canonical_google_selection",
    target,
    classification,
    blockers,
    location: location ? {
      id: clean(location.id, 200),
      ownerMatches: true,
      provider: clean(location.provider, 50),
      integrationId: clean(location.integration_id, 200),
      providerAccountName: clean(location.provider_account_name, 300),
      providerLocationName: clean(location.provider_location_name, 300),
      legacyOrganizationPresent: Boolean(clean(location.organization_id, 200)),
      legacyClientPresent: Boolean(clean(location.client_id, 200)),
    } : null,
    canonicalIntegration: integration ? {
      id: clean(integration.id, 200),
      usable: integration.active !== false && integration.needs_reauth !== true,
      providerSubjectFingerprint: fingerprint(integration.provider_subject),
    } : null,
    historicalIntegrationIds,
    existingSelection: selection ? {
      integrationId: clean(selection.integration_id, 200),
      providerAccountName: clean(selection.provider_account_name, 300),
      providerSubjectFingerprint: fingerprint(selection.provider_subject),
      version: Number(selection.version) || null,
      targetMatch: selectionTargetMatches(selection, target, integration),
      validated: selectionIsValidated(selection),
      exactMatch: exactSelection(selection, target, integration),
    } : null,
    googleVerification,
    preservation,
  };
  return { manifest, checksum: checksumManifest(manifest) };
}

function isSelectionConflict(error) {
  return error?.code === "selection_version_conflict" || error?.code === "selection_version_required" || Number(error?.code) === 11000;
}

export async function applyLocationFirstPhase2Migration(input, expectedChecksum, dependencies = {}) {
  const checksum = clean(expectedChecksum, 128);
  if (!/^[a-f0-9]{64}$/.test(checksum)) {
    throw migrationError("migration_manifest_checksum_required", "a reviewed SHA-256 manifest checksum is required", 400);
  }
  const current = await buildLocationFirstPhase2Manifest(input, dependencies);
  if (current.checksum !== checksum) {
    throw migrationError("migration_manifest_stale", "migration state changed after manifest review");
  }
  if (current.manifest.classification === "blocked") {
    throw migrationError("migration_blocked", "migration preconditions are not satisfied");
  }
  if (current.manifest.classification === "already_migrated") {
    return { status: "already_migrated", checksum: current.checksum, manifest: current.manifest };
  }

  const { db } = dependencies;
  const integration = await db.collection("integrations").findOne({
    id: current.manifest.target.integrationId,
    user_id: current.manifest.target.userId,
    provider: "google",
  });
  const saveSelection = dependencies.saveSelection || saveGoogleSelection;
  try {
    const selection = await saveSelection({
      userId: current.manifest.target.userId,
      integration,
      providerAccountName: current.manifest.target.providerAccountName,
      expectedVersion: current.manifest.existingSelection?.version ?? undefined,
      collection: db.collection("google_user_preferences"),
      now: dependencies.now || new Date(),
    });
    return { status: "applied", checksum: current.checksum, selectionVersion: selection.version, manifest: current.manifest };
  } catch (error) {
    if (!isSelectionConflict(error)) throw error;
    const selection = await db.collection("google_user_preferences").findOne({ user_id: current.manifest.target.userId });
    if (exactSelection(selection, current.manifest.target, integration)) {
      return { status: "already_migrated", checksum: current.checksum, selectionVersion: selection.version, manifest: current.manifest };
    }
    throw migrationError("selection_version_conflict", "canonical selection changed concurrently");
  }
}
