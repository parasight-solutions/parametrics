function text(value) { return String(value ?? "").trim(); }
function safeId(doc) { return text(doc?.id || doc?._id) || null; }

async function read(db, name) {
  return db.collection(name).find({}, { projection: {
    id: 1, user_id: 1, location_id: 1, provider: 1, provider_subject: 1,
    integration_id: 1, provider_account_name: 1, provider_location_name: 1,
    organization_id: 1, client_id: 1, version: 1,
  } }).toArray();
}

function childConflicts(rows, collectionName, locationsById) {
  const missing = [];
  const conflicting = [];
  for (const row of rows) {
    const id = safeId(row);
    const userId = text(row.user_id);
    const locationId = text(row.location_id);
    if (!userId || !locationId || !locationsById.has(locationId)) {
      missing.push({ collection: collectionName, id, userId: userId || null, locationId: locationId || null });
      continue;
    }
    const location = locationsById.get(locationId);
    if (text(location.user_id) !== userId) conflicting.push({ collection: collectionName, id, userId, locationId });
  }
  return { missing, conflicting };
}

export async function runLocationFirstAudit(db) {
  const names = ["locations", "integrations", "posts", "reviews", "recurrence_rules", "google_user_preferences", "reports", "report_runs", "orgs"];
  const entries = await Promise.all(names.map(async (name) => [name, await read(db, name)]));
  const data = Object.fromEntries(entries);
  const locationsById = new Map(data.locations.map((row) => [text(row.id), row]).filter(([id]) => id));
  const integrationsById = new Map(data.integrations.map((row) => [text(row.id), row]).filter(([id]) => id));
  const orgKeys = new Set(data.orgs.map((row) => `${text(row.user_id)}|${text(row.id)}`));

  const orphanedLocations = data.locations.filter((row) => !text(row.user_id) || !text(row.id)).map((row) => ({ id: safeId(row), userId: text(row.user_id) || null }));
  const duplicateGroups = new Map();
  for (const location of data.locations) {
    const key = `${text(location.user_id)}|${text(location.provider)}|${text(location.provider_location_name)}`;
    if (!text(location.user_id) || !text(location.provider_location_name)) continue;
    const group = duplicateGroups.get(key) || [];
    group.push(safeId(location));
    duplicateGroups.set(key, group);
  }
  const duplicateProviderLocations = [...duplicateGroups.values()].filter((ids) => ids.length > 1).map((locationIds) => ({ locationIds }));

  const invalidIntegrations = data.integrations.filter((row) => row.provider === "google" && !text(row.provider_subject)).map((row) => ({ id: safeId(row), userId: text(row.user_id) || null }));
  const subjectsByUser = new Map();
  for (const integration of data.integrations.filter((row) => row.provider === "google" && text(row.user_id) && text(row.provider_subject))) {
    const subjects = subjectsByUser.get(integration.user_id) || new Set();
    subjects.add(integration.provider_subject);
    subjectsByUser.set(integration.user_id, subjects);
  }
  const multipleGoogleIdentities = [...subjectsByUser.entries()].filter(([, subjects]) => subjects.size > 1).map(([userId, subjects]) => ({ userId, subjectCount: subjects.size }));
  const invalidLocationBindings = data.locations.filter((location) => {
    const integration = integrationsById.get(text(location.integration_id));
    return location.provider === "google" && (!integration || text(integration.user_id) !== text(location.user_id) || integration.provider !== "google" || !text(location.provider_account_name));
  }).map((row) => ({ id: safeId(row), userId: text(row.user_id) || null, integrationId: text(row.integration_id) || null }));

  const childResults = [
    childConflicts(data.posts, "posts", locationsById),
    childConflicts(data.reviews, "reviews", locationsById),
    childConflicts(data.recurrence_rules, "recurrence_rules", locationsById),
  ];
  const orphanedResources = childResults.flatMap((result) => result.missing);
  const conflictingOwnership = childResults.flatMap((result) => result.conflicting);
  const selectionConflicts = data.google_user_preferences.filter((preference) => {
    const integration = integrationsById.get(text(preference.integration_id));
    return !integration || integration.user_id !== preference.user_id || integration.provider_subject !== preference.provider_subject;
  }).map((row) => ({ userId: text(row.user_id) || null, integrationId: text(row.integration_id) || null }));
  const preferencesByUser = new Map(data.google_user_preferences.map((row) => [text(row.user_id), row]).filter(([userId]) => userId));
  const accountSelectionConflicts = data.locations.filter((location) => {
    const preference = preferencesByUser.get(text(location.user_id));
    return preference && (text(location.integration_id) !== text(preference.integration_id) ||
      text(location.provider_account_name) !== text(preference.provider_account_name));
  }).map((row) => ({ id: safeId(row), userId: text(row.user_id) || null }));
  const legacyReports = [...data.reports.map((row) => ({ collection: "reports", id: safeId(row) })), ...data.report_runs.map((row) => ({ collection: "report_runs", id: safeId(row) }))];
  const ambiguousAiProfiles = data.locations.filter((row) => !text(row.organization_id) || !orgKeys.has(`${text(row.user_id)}|${text(row.organization_id)}`)).map((row) => ({ id: safeId(row), userId: text(row.user_id) || null }));
  const legacyBindings = data.locations.filter((row) => text(row.organization_id) || text(row.client_id)).map((row) => ({ id: safeId(row), organizationBound: Boolean(text(row.organization_id)), clientBound: Boolean(text(row.client_id)) }));

  const details = { orphanedLocations, duplicateProviderLocations, invalidIntegrations, multipleGoogleIdentities, invalidLocationBindings, orphanedResources, conflictingOwnership, selectionConflicts, accountSelectionConflicts, legacyBindings, legacyReports, ambiguousAiProfiles };
  const conflicted = duplicateProviderLocations.length + invalidIntegrations.length + multipleGoogleIdentities.length + invalidLocationBindings.length + conflictingOwnership.length + selectionConflicts.length + accountSelectionConflicts.length + ambiguousAiProfiles.length;
  const orphaned = orphanedLocations.length + orphanedResources.length;
  const scanned = Object.values(data).reduce((sum, rows) => sum + rows.length, 0);
  return {
    summary: { scanned, eligible: Math.max(0, data.locations.length - orphanedLocations.length - invalidLocationBindings.length), conflicted, orphaned, skipped: legacyReports.length },
    collections: Object.fromEntries(names.map((name) => [name, { scanned: data[name].length }])),
    details,
  };
}
