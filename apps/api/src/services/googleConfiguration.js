import { createHash, randomUUID } from "node:crypto";
import { listGoogleIntegrations } from "../integrations/google.store.js";
import { col, withMongoTransaction } from "../lib/mongo.js";
import { getGoogleSelection, resolveCanonicalGoogleIntegration, saveGoogleSelection, toSelectionState } from "./googleSelection.js";

export const googleConfigurationError = (status, code, message) =>
  Object.assign(new Error(message), { status, code });

const locationNamePattern = /^locations\/\d+$/;

export function validateLocationNames(names) {
  if (!Array.isArray(names) || !names.length ||
      names.some((name) => typeof name !== "string" || !locationNamePattern.test(name)) ||
      new Set(names).size !== names.length) {
    throw googleConfigurationError(400, "invalid_google_location_selection", "Select at least one location and provide unique Google location names.");
  }
  return names;
}

export function resolveConfigurationLocations(providerLocations, names) {
  const available = new Map(providerLocations.map((row) => [row.name, row]));
  const selected = names.map((name) => available.get(name));
  if (selected.some((row) => !row)) {
    throw googleConfigurationError(403, "google_location_not_accessible", "A selected location is no longer accessible in this Google account.");
  }
  return selected;
}

function bindingConflict() {
  return googleConfigurationError(409, "google_location_binding_conflict",
    "A selected location conflicts with an existing import. Review your location choices or contact support.");
}

export async function saveGoogleConfiguration({
  userId, accountName, integration, expectedVersion, locations,
}, {
  transaction = withMongoTransaction,
  collection = col,
  listIntegrations = listGoogleIntegrations,
} = {}) {
  const preferences = await collection("google_user_preferences");
  const importedLocations = await collection("locations");
  const names = locations.map(({ name }) => name);
  const configurationHash = createHash("sha256").update(JSON.stringify([
    integration.id, integration.provider_subject, accountName, [...names].sort(),
  ])).digest("hex");

  return transaction(async (session) => {
    const existing = await getGoogleSelection(userId, { collection: preferences, session });
    const canonical = resolveCanonicalGoogleIntegration(await listIntegrations(userId, { session }), existing);
    if (canonical.integration?.id !== integration.id ||
        canonical.integration?.provider_subject !== integration.provider_subject ||
        canonical.integration?.user_id !== userId) {
      throw googleConfigurationError(409, "google_identity_selection_mismatch", "The canonical Google connection changed. Reload Integrations and try again.");
    }

    const replay = existing?.configuration_hash === configurationHash &&
      (existing.version === expectedVersion || existing.version === (expectedVersion ?? 0) + 1);
    if (!replay && existing && expectedVersion == null) {
      throw googleConfigurationError(428, "selection_version_required", "expectedVersion is required for an existing selection.");
    }
    if (!replay && (existing?.version ?? null) !== (expectedVersion ?? null)) {
      throw googleConfigurationError(409, "selection_version_conflict", "Google account selection version conflict.");
    }

    const binding = {
      user_id: userId, provider: "google", integration_id: integration.id,
      provider_account_name: accountName,
    };
    const rows = await importedLocations.find({
      provider: "google", provider_location_name: { $in: names },
    }, { session }).toArray();
    const byName = new Map();
    for (const row of rows) {
      if (byName.has(row.provider_location_name) ||
          Object.entries(binding).some(([key, value]) => row[key] !== value)) {
        throw bindingConflict();
      }
      byName.set(row.provider_location_name, row);
    }

    if (replay) {
      if (byName.size !== names.length) {
        throw googleConfigurationError(409, "selection_version_conflict", "The saved locations changed. Review your configuration and try again.");
      }
      return {
        selection: toSelectionState(existing, canonical),
        imports: { inserted: 0, updated: 0, unchanged: names.length },
      };
    }

    const now = new Date();
    const selection = await saveGoogleSelection({
      userId, integration: canonical.integration, providerAccountName: accountName,
      expectedVersion, collection: preferences, session, configurationHash, now,
    });
    const imports = { inserted: 0, updated: 0, unchanged: 0 };
    for (const { name, title, storeCode, websiteUri, primaryPhone, address, mapsUri, placeId } of locations) {
      const metadata = { title, storeCode, websiteUri, primaryPhone, address, mapsUri, placeId, updated_at: now };
      const row = byName.get(name);
      if (row) {
        const result = await importedLocations.updateOne(
          { _id: row._id, ...binding, provider_location_name: name },
          { $set: metadata },
          { session },
        );
        if (result.matchedCount !== 1) throw bindingConflict();
        imports.updated++;
      } else {
        // Configuration saves racing to import the same Google resource share the same insert key.
        try {
          await importedLocations.insertOne({
            _id: `google:${name}`, id: randomUUID(), ...binding,
            provider_location_name: name, status: "active", created_at: now, ...metadata,
          }, { session });
        } catch (error) {
          if (error?.code === 11000) throw bindingConflict();
          throw error;
        }
        imports.inserted++;
      }
    }
    return { selection: toSelectionState(selection, canonical), imports };
  });
}
