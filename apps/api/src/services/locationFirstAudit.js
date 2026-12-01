const AUDIT_PROJECTION = Object.freeze({
  _id: 1, id: 1, user_id: 1, requested_by_user_id: 1, location_id: 1,
  provider: 1, provider_subject: 1, integration_id: 1,
  provider_account_name: 1, provider_location_name: 1,
  organization_id: 1, client_id: 1, version: 1,
});

function text(value) { return String(value ?? "").trim(); }
function safeId(doc) { return text(doc?.id || doc?._id) || null; }
function scopeKey(userId, locationId) { return `${text(userId)}\u0000${text(locationId)}`; }

async function scan(db, name, visit) {
  const cursor = db.collection(name).find({}, { projection: AUDIT_PROJECTION });
  if (typeof cursor.batchSize === "function") cursor.batchSize(500);
  let count = 0;
  if (cursor && typeof cursor[Symbol.asyncIterator] === "function") {
    for await (const row of cursor) { count++; visit(row); }
    return count;
  }
  for (const row of await cursor.toArray()) { count++; visit(row); }
  return count;
}

function compactLocation(location) {
  return {
    id: text(location.id), user_id: text(location.user_id), provider: text(location.provider),
    integration_id: text(location.integration_id), provider_account_name: text(location.provider_account_name),
    provider_location_name: text(location.provider_location_name), organization_id: text(location.organization_id),
    client_id: text(location.client_id),
  };
}

export async function runLocationFirstAudit(db) {
  const names = ["locations", "integrations", "posts", "reviews", "recurrence_rules", "google_user_preferences", "reports", "report_runs", "orgs"];
  const counts = Object.fromEntries(names.map((name) => [name, 0]));
  const integrationsById = new Map();
  const subjectsByUser = new Map();
  counts.integrations = await scan(db, "integrations", (row) => {
    const id = text(row.id);
    if (id) integrationsById.set(id, row);
    if (row.provider === "google" && text(row.user_id) && text(row.provider_subject)) {
      const subjects = subjectsByUser.get(row.user_id) || new Set();
      subjects.add(row.provider_subject);
      subjectsByUser.set(row.user_id, subjects);
    }
  });
  const orgKeys = new Set();
  counts.orgs = await scan(db, "orgs", (row) => {
    if (text(row.user_id) && text(row.id)) orgKeys.add(scopeKey(row.user_id, row.id));
  });
  const preferencesByUser = new Map();
  const selectionConflicts = [];
  counts.google_user_preferences = await scan(db, "google_user_preferences", (row) => {
    const userId = text(row.user_id);
    if (userId) preferencesByUser.set(userId, row);
    const integration = integrationsById.get(text(row.integration_id));
    if (!integration || text(integration.user_id) !== userId || text(integration.provider_subject) !== text(row.provider_subject)) {
      selectionConflicts.push({ userId: userId || null, integrationId: text(row.integration_id) || null });
    }
  });

  const locationsByScope = new Map();
  const ownersByLocationId = new Map();
  const idRecordCounts = new Map();
  const providerGroups = new Map();
  const orphanedLocations = [];
  const invalidLocationBindings = [];
  const legacyBindings = [];
  const ambiguousAiProfiles = [];
  const accountSelectionConflicts = [];
  counts.locations = await scan(db, "locations", (raw) => {
    const location = compactLocation(raw);
    if (!location.user_id || !location.id) {
      orphanedLocations.push({ id: safeId(raw), userId: location.user_id || null });
      return;
    }
    const key = scopeKey(location.user_id, location.id);
    const scoped = locationsByScope.get(key) || [];
    scoped.push(location);
    locationsByScope.set(key, scoped);
    const owners = ownersByLocationId.get(location.id) || new Set();
    owners.add(location.user_id);
    ownersByLocationId.set(location.id, owners);
    idRecordCounts.set(location.id, (idRecordCounts.get(location.id) || 0) + 1);
    if (location.provider_location_name) {
      const providerKey = `${location.user_id}\u0000${location.provider}\u0000${location.provider_location_name}`;
      const group = providerGroups.get(providerKey) || [];
      group.push(location.id);
      providerGroups.set(providerKey, group);
    }
    const integration = integrationsById.get(location.integration_id);
    if (location.provider === "google" && (!integration || text(integration.user_id) !== location.user_id || integration.provider !== "google" || !location.provider_account_name)) {
      invalidLocationBindings.push({ id: location.id, userId: location.user_id, integrationId: location.integration_id || null });
    }
    if (location.organization_id || location.client_id) legacyBindings.push({ id: location.id, organizationBound: Boolean(location.organization_id), clientBound: Boolean(location.client_id) });
    if (!location.organization_id || !orgKeys.has(scopeKey(location.user_id, location.organization_id))) ambiguousAiProfiles.push({ id: location.id, userId: location.user_id });
    const preference = preferencesByUser.get(location.user_id);
    if (preference && (location.integration_id !== text(preference.integration_id) || location.provider_account_name !== text(preference.provider_account_name))) accountSelectionConflicts.push({ id: location.id, userId: location.user_id });
  });

  const duplicateLocationIds = [...idRecordCounts.entries()].filter(([, count]) => count > 1).map(([locationId, recordCount]) => ({ locationId, ownerUserIds: [...ownersByLocationId.get(locationId)].sort(), recordCount }));
  const crossUserLocationIdCollisions = duplicateLocationIds.filter((row) => row.ownerUserIds.length > 1);
  const duplicateProviderLocations = [...providerGroups.values()].filter((ids) => ids.length > 1).map((locationIds) => ({ locationIds }));
  const invalidIntegrations = [];
  for (const integration of integrationsById.values()) if (integration.provider === "google" && !text(integration.provider_subject)) invalidIntegrations.push({ id: safeId(integration), userId: text(integration.user_id) || null });
  const multipleGoogleIdentities = [...subjectsByUser.entries()].filter(([, subjects]) => subjects.size > 1).map(([userId, subjects]) => ({ userId, subjectCount: subjects.size }));

  const orphanedResources = [];
  const conflictingOwnership = [];
  const missingLocations = [];
  const foreignLocationReferences = [];
  const ambiguousLocationReferences = [];
  const legacyReports = [];
  function classifyChild(row, collectionName, legacyReport = false) {
    const id = safeId(row);
    const explicitUserId = text(row.user_id);
    const requestedByUserId = text(row.requested_by_user_id);
    const locationId = text(row.location_id);
    if (explicitUserId && requestedByUserId && explicitUserId !== requestedByUserId) {
      const conflict = { collection: collectionName, id, userId: explicitUserId, requestedByUserId, locationId: locationId || null };
      conflictingOwnership.push(conflict); foreignLocationReferences.push(conflict); return;
    }
    const userId = explicitUserId || (collectionName === "report_runs" ? requestedByUserId : "");
    if (!locationId || !userId) {
      if (legacyReport) legacyReports.push({ collection: collectionName, id });
      else orphanedResources.push({ collection: collectionName, id, userId: userId || null, locationId: locationId || null });
      return;
    }
    const exact = locationsByScope.get(scopeKey(userId, locationId)) || [];
    if (exact.length === 1) return;
    if (exact.length > 1) {
      const conflict = { collection: collectionName, id, userId, locationId, matchingLocationCount: exact.length };
      conflictingOwnership.push(conflict); ambiguousLocationReferences.push(conflict); return;
    }
    const owners = ownersByLocationId.get(locationId);
    if (owners?.size) {
      const conflict = { collection: collectionName, id, userId, locationId, locationOwnerUserIds: [...owners].sort() };
      conflictingOwnership.push(conflict); foreignLocationReferences.push(conflict); return;
    }
    const missing = { collection: collectionName, id, userId, locationId };
    orphanedResources.push(missing); missingLocations.push(missing);
  }
  for (const name of ["posts", "reviews", "recurrence_rules"]) counts[name] = await scan(db, name, (row) => classifyChild(row, name));
  counts.reports = await scan(db, "reports", (row) => classifyChild(row, "reports", true));
  counts.report_runs = await scan(db, "report_runs", (row) => classifyChild(row, "report_runs", true));

  const details = { orphanedLocations, duplicateLocationIds, crossUserLocationIdCollisions, duplicateProviderLocations, invalidIntegrations, multipleGoogleIdentities, invalidLocationBindings, orphanedResources, missingLocations, foreignLocationReferences, ambiguousLocationReferences, conflictingOwnership, selectionConflicts, accountSelectionConflicts, legacyBindings, legacyReports, ambiguousAiProfiles };
  const conflicted = duplicateLocationIds.length + duplicateProviderLocations.length + invalidIntegrations.length + multipleGoogleIdentities.length + invalidLocationBindings.length + conflictingOwnership.length + selectionConflicts.length + accountSelectionConflicts.length + ambiguousAiProfiles.length;
  const orphaned = orphanedLocations.length + orphanedResources.length;
  const scanned = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const eligible = [...locationsByScope.values()].filter((rows) => rows.length === 1).length - invalidLocationBindings.length;
  return { summary: { scanned, eligible: Math.max(0, eligible), conflicted, orphaned, skipped: legacyReports.length }, collections: Object.fromEntries(names.map((name) => [name, { scanned: counts[name] }])), details };
}
