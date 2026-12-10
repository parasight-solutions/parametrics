import { createHash, randomUUID } from "node:crypto";
import { listGoogleIntegrations } from "../integrations/google.store.js";
import { col, withMongoTransaction } from "../lib/mongo.js";
import {
  assertGoogleSelectionVersion, getGoogleSelection, googleWorkspace, lastGoogleWorkspace, legacyGoogleWorkspaces,
  resolveCanonicalGoogleIntegration, toSelectionState, usableGoogleIdentity, validGoogleDate, writeGoogleWorkspaceSelection,
} from "./googleSelection.js";
import { connectionEpoch, epochFilter, GOOGLE_DISCONNECTED } from "./googleConnection.js";
import { inspectGoogleWorkspaceMigration } from "./googleWorkspaceMigration.js";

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

export async function workspacesForIdentitySwitch(selection, userId, collection = col, session) {
  if (Array.isArray(selection?.workspaces)) return selection.workspaces;
  const audit = await inspectGoogleWorkspaceMigration({ collection }, userId, { session });
  if (audit.status === "blocked") {
    throw googleConfigurationError(409, "google_location_binding_conflict",
      "Existing Google account or location bindings are ambiguous. Contact support before switching identities.");
  }
  return audit.patch?.workspaces ?? [];
}

function bindingConflict() {
  return googleConfigurationError(409, "google_location_binding_conflict",
    "A selected location is already imported through another Google identity or business account, or its binding is ambiguous. Remove it from this selection.");
}

export async function switchGoogleIdentity({ userId, integrationId, expectedVersion, verifiedAccounts }, {
  transaction = withMongoTransaction, collection = col,
} = {}) {
  const preferences = await collection("google_user_preferences");
  const integrations = await collection("integrations");
  return transaction(async (session) => {
    const existing = await getGoogleSelection(userId, { collection: preferences, session });
    assertGoogleSelectionVersion(existing, expectedVersion);
    const integration = await integrations.findOne({ user_id: userId, provider: "google", id: integrationId }, { session });
    if (!integration) throw googleConfigurationError(404, "invalid_google_integration", "Google identity not found.");
    if (!usableGoogleIdentity(integration)) throw googleConfigurationError(409, "reauth_required", "Reconnect this Google identity before selecting it.");
    const workspaces = await workspacesForIdentitySwitch(existing, userId, collection, session);
    if (Array.isArray(existing?.workspaces) && existing.integration_id === integrationId && !verifiedAccounts?.size) {
      return toSelectionState(existing, { integration });
    }
    const last = lastGoogleWorkspace(workspaces.filter((row) => row.provider_subject === integration.provider_subject), integrationId);
    const selection = await writeGoogleWorkspaceSelection(preferences, existing, userId, {
      integration_id: integration.id,
      provider_subject: integration.provider_subject,
      provider_account_name: last?.provider_account_name ?? null,
      validated_at: last?.validated_at ?? null,
      configuration_hash: null,
      workspaces,
    }, session);
    if (verifiedAccounts?.size) {
      await restoreGoogleWorkspaces(selection, integration, verifiedAccounts, session, collection);
      return toSelectionState(await getGoogleSelection(userId, { collection: preferences, session }), { integration });
    }
    return toSelectionState(selection, { integration });
  });
}

export async function restoreGoogleWorkspaces(selection, integration, verifiedAccounts, session, collection = col) {
  if (!selection || !verifiedAccounts.size) return;
  const locations = await collection("locations");
  const workspaces = await legacyGoogleWorkspaces(selection, locations, { session });
  const epoch = connectionEpoch(integration);
  const now = new Date();
  const restored = new Set();
  const updated = [];
  for (const workspace of workspaces) {
    const { provider_account_name: account, location_names: names } = workspace;
    if (workspace.integration_id !== integration.id || workspace.provider_subject !== integration.provider_subject ||
        !names.length || !names.every((name) => verifiedAccounts.get(account)?.has(name))) {
      updated.push(workspace);
      continue;
    }
    const bound = {
      user_id: integration.user_id, integration_id: integration.id, provider: "google", provider_account_name: account,
      provider_location_name: { $in: names },
    };
    const suspension = {
      "google_suspension.reason": GOOGLE_DISCONNECTED,
      "google_suspension.subject": integration.provider_subject,
      "google_suspension.epoch": epoch,
    };
    const rows = await locations.find({
      ...bound, $or: [suspension, { google_suspension: null, google_connection_epoch: epochFilter(epoch) }],
    }, { session, projection: { id: 1, provider_location_name: 1, google_suspension: 1 } }).toArray();
    if (rows.length !== names.length || new Set(rows.map((row) => row.provider_location_name)).size !== names.length) {
      updated.push(workspace);
      continue;
    }
    await locations.updateMany({ ...bound, ...suspension }, {
      $set: { google_connection_epoch: epoch, google_resume: { epoch, verified_at: now },
        google_recovery: { pending: true, resumed: 0, missed: 0 } },
      $unset: { google_suspension: "" },
    }, { session });
    const resumed = rows.filter((row) => row.google_suspension).map(({ id }) => id);
    if (resumed.length) await (await collection("recurrence_rules")).updateMany({
      user_id: integration.user_id, location_id: { $in: resumed }, enabled: true,
    }, { $set: { next_slot_at: now } }, { session });
    restored.add(account);
    updated.push({ ...workspace, validated_at: now });
  }
  if (restored.size) {
    const active = selection.integration_id === integration.id && restored.has(selection.provider_account_name);
    await (await collection("google_user_preferences")).updateOne({ user_id: integration.user_id, version: selection.version },
      { $set: { workspaces: updated, ...(active && { validated_at: now }) },
        ...(active && { $unset: { disconnected_at: "", disconnect_summary: "" } }) }, { session });
  }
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
        canonical.integration?.user_id !== userId ||
        connectionEpoch(canonical.integration) !== connectionEpoch(integration)) {
      throw googleConfigurationError(409, "google_identity_selection_mismatch", "The canonical Google connection changed. Reload Integrations and try again.");
    }

    const replay = existing?.configuration_hash === configurationHash &&
      (existing.version === expectedVersion || existing.version === (expectedVersion ?? 0) + 1);
    if (!replay) assertGoogleSelectionVersion(existing, expectedVersion);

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
        savedAccountCount: existing.workspaces?.filter((row) => row.integration_id === integration.id).length ?? 1,
        imports: { inserted: 0, updated: 0, unchanged: names.length },
        ...(Array.from(byName.values()).some((row) => row.google_resume) && { recoveryPending: true }),
      };
    }

    const now = new Date();
    const workspaces = await legacyGoogleWorkspaces(existing, importedLocations, { session });
    const previous = googleWorkspace({ workspaces }, integration, accountName);
    const workspace = {
      integration_id: integration.id, provider_subject: integration.provider_subject,
      provider_account_name: accountName, location_names: names, selected_at: now, validated_at: now,
      last_location_id: [...byName.values()].some((row) => row.id === previous?.last_location_id)
        ? previous.last_location_id : null,
    };
    const selection = await writeGoogleWorkspaceSelection(preferences, existing, userId, {
      integration_id: integration.id, provider_subject: integration.provider_subject,
      provider_account_name: accountName, selected_at: now, validated_at: now,
      configuration_hash: configurationHash,
      workspaces: [workspace, ...workspaces.filter((row) => row !== previous)],
    }, session);
    const imports = { inserted: 0, updated: 0, unchanged: 0 };
    let locationsRestored = 0;
    const epoch = connectionEpoch(canonical.integration);
    for (const { name, title, storeCode, websiteUri, primaryPhone, address, mapsUri, placeId } of locations) {
      const metadata = { title, storeCode, websiteUri, primaryPhone, address, mapsUri, placeId, updated_at: now };
      const row = byName.get(name);
      if (row) {
        const suspension = row.google_suspension;
        const matchingSuspension = suspension?.reason === GOOGLE_DISCONNECTED &&
          suspension.subject === canonical.integration.provider_subject && suspension.epoch === epoch;
        if (suspension && !matchingSuspension) throw bindingConflict();
        const restore = matchingSuspension && row.active !== false &&
          !["disabled", "deleted", "inactive"].includes(row.status);
        const result = await importedLocations.updateOne(
          { _id: row._id, ...binding, provider_location_name: name },
          restore ? {
            $set: { ...metadata, google_connection_epoch: epoch, google_resume: { epoch, verified_at: now },
              google_recovery: { pending: true, resumed: 0, missed: 0 } },
            $unset: { google_suspension: "" },
          } : { $set: { ...metadata, ...(epoch && { google_connection_epoch: epoch }) } },
          { session },
        );
        if (result.matchedCount !== 1) throw bindingConflict();
        if (restore) {
          locationsRestored++;
          const rules = await collection("recurrence_rules");
          await rules.updateMany({ user_id: userId, location_id: row.id, enabled: true }, {
            $set: { next_slot_at: now },
          }, { session });
        }
        imports.updated++;
      } else {
        // Configuration saves racing to import the same Google resource share the same insert key.
        try {
          await importedLocations.insertOne({
            _id: `google:${name}`, id: randomUUID(), ...binding,
            provider_location_name: name, status: "active", created_at: now, ...metadata,
            ...(epoch && { google_connection_epoch: epoch }),
          }, { session });
        } catch (error) {
          if (error?.code === 11000) throw bindingConflict();
          throw error;
        }
        imports.inserted++;
      }
    }
    return {
      selection: toSelectionState(selection, canonical), imports,
      savedAccountCount: selection.workspaces.filter((row) => row.integration_id === integration.id).length,
      ...(locationsRestored > 0 && { locationsRestored, recoveryPending: true }),
    };
  });
}
