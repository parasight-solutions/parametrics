import { col } from "../lib/mongo.js";

function clean(value, max = 500) {
  const text = String(value ?? "").trim();
  return text && text.length <= max ? text : text.slice(0, max);
}

function selectionError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function isDuplicateKey(error) {
  return Number(error?.code) === 11000;
}

export const validGoogleDate = (value) => Boolean(value && Number.isFinite(new Date(value).getTime()));
export const usableGoogleIdentity = (item) => item?.provider === "google" &&
  item.active !== false && item.connection_status !== "disconnected" &&
  item.needs_reauth !== true && Boolean(item.provider_subject);

export function googleWorkspace(selection, integration, accountName) {
  return Array.isArray(selection?.workspaces) ? selection.workspaces.find((row) => row.integration_id === integration.id &&
    row.provider_subject === integration.provider_subject && row.provider_account_name === accountName) : undefined;
}

export function lastGoogleWorkspace(workspaces, integrationId) {
  const candidates = workspaces.filter((row) => row.integration_id === integrationId);
  return candidates.find((row) => validGoogleDate(row.selected_at)) ??
    (candidates.length === 1 ? candidates[0] : null);
}

export function googleLocationInWorkspace(selection, integration, location, { background = false } = {}) {
  if (!selection || !Number.isSafeInteger(selection.version) || selection.version < 1) return false;
  const selected = !selection.disconnected_at && selection.integration_id === integration.id &&
    selection.provider_subject === integration.provider_subject &&
    selection.provider_account_name === location.provider_account_name && validGoogleDate(selection.validated_at);
  if (!Array.isArray(selection.workspaces)) return selected;
  const workspace = googleWorkspace(selection, integration, location.provider_account_name);
  return (background || selected) && validGoogleDate(workspace?.validated_at) &&
    Array.isArray(workspace.location_names) && workspace.location_names.includes(location.provider_location_name);
}

// A validated legacy selection authorized all currently imported locations in its account.
export async function legacyGoogleWorkspaces(selection, locations, { session } = {}) {
  if (Array.isArray(selection?.workspaces)) return selection.workspaces;
  if (!selection?.provider_subject || !/^accounts\/\d+$/.test(selection.provider_account_name) ||
      (!validGoogleDate(selection.validated_at) && !selection.disconnected_at)) return [];
  const rows = await locations.find({
    user_id: selection.user_id, provider: "google", integration_id: selection.integration_id,
    provider_account_name: selection.provider_account_name,
  }, { session, projection: { id: 1, provider_location_name: 1 } }).toArray();
  const names = rows.map(({ provider_location_name }) => provider_location_name);
  if (names.some((name) => !/^locations\/\d+$/.test(name)) || new Set(names).size !== names.length ||
      rows.some(({ id }) => !id) || new Set(rows.map(({ id }) => id)).size !== rows.length) {
    throw selectionError(409, "google_location_binding_conflict", "Existing Google locations have ambiguous bindings. Ask support to review them before switching.");
  }
  return [{
    integration_id: selection.integration_id, provider_subject: selection.provider_subject,
    provider_account_name: selection.provider_account_name, location_names: names,
    selected_at: selection.selected_at ?? selection.validated_at ?? selection.disconnected_at ?? null,
    validated_at: selection.disconnected_at ? null : selection.validated_at,
  }];
}

export function assertGoogleSelectionVersion(existing, expectedVersion) {
  if (existing && expectedVersion == null) {
    throw selectionError(428, "selection_version_required", "expectedVersion is required for an existing selection.");
  }
  if ((existing?.version ?? null) !== (expectedVersion ?? null)) {
    throw selectionError(409, "selection_version_conflict", "Google account selection version conflict. Reload Integrations.");
  }
}

export async function writeGoogleWorkspaceSelection(preferences, existing, userId, patch, session) {
  const version = (existing?.version ?? 0) + 1;
  if (!existing) {
    try {
      await preferences.insertOne({ user_id: userId, ...patch, version }, { session });
    } catch (error) {
      if (isDuplicateKey(error)) throw selectionError(409, "selection_version_conflict", "Google account selection already exists.");
      throw error;
    }
  } else {
    const result = await preferences.updateOne({ user_id: userId, version: existing.version }, {
      $set: { ...patch, version },
      $unset: { disconnected_at: "", disconnect_summary: "" },
    }, { session });
    if (result.matchedCount !== 1) throw selectionError(409, "selection_version_conflict", "Google account selection changed.");
  }
  return { ...existing, ...patch, user_id: userId, version, disconnected_at: null };
}

export async function getGoogleSelection(userId, options = {}) {
  const uid = clean(userId, 200);
  if (!uid) throw selectionError(401, "unauthorized", "authenticated user required");
  const collection = options.collection || await col("google_user_preferences");
  return collection.findOne({ user_id: uid }, { session: options.session });
}

export function resolveCanonicalGoogleIntegration(integrations, selection = null) {
  if (Array.isArray(selection?.workspaces)) {
    const active = integrations.find((item) => usableGoogleIdentity(item) &&
      item.id === selection.integration_id && item.provider_subject === selection.provider_subject);
    return { status: active ? "connected" : "disconnected", integration: active ?? null };
  }
  const usable = (Array.isArray(integrations) ? integrations : []).filter((item) =>
    item?.provider === "google" && item.active !== false && item.connection_status !== "disconnected" &&
    item.needs_reauth !== true && clean(item.provider_subject, 300) &&
    (!selection?.disconnected_at || item.oauth_selection_version === selection.version)
  );
  if (!usable.length) return { status: "disconnected", integration: null };
  const validatedAt = selection?.validated_at instanceof Date
    ? selection.validated_at
    : new Date(selection?.validated_at || Number.NaN);
  const selectionIsValidated = !Number.isNaN(validatedAt.getTime());
  const selected = selectionIsValidated && usable.find((item) =>
    item.id === selection.integration_id && item.provider_subject === selection.provider_subject
  );
  if (selected) return { status: "connected", integration: selected };
  const subjects = new Set(usable.map((item) => clean(item.provider_subject, 300)));
  if (subjects.size !== 1) return { status: "migration_required", integration: null };
  return {
    status: "connected",
    integration: usable.find((item) => item.is_active === true) || usable[0],
  };
}

export async function saveGoogleSelection({
  userId,
  integration,
  providerAccountName,
  expectedVersion,
  collection: suppliedCollection,
  session,
  configurationHash,
  now = new Date(),
}) {
  const uid = clean(userId, 200);
  const integrationId = clean(integration?.id, 200);
  const subject = clean(integration?.provider_subject, 300);
  const accountName = clean(providerAccountName, 300);
  if (!uid || integration?.user_id !== uid || integration?.provider !== "google" || !integrationId || !subject) {
    throw selectionError(403, "invalid_google_integration", "Google integration is not available to this user");
  }
  if (!/^accounts\/\d+$/.test(accountName)) {
    throw selectionError(400, "invalid_google_account", "providerAccountName must match accounts/<id>");
  }
  const collection = suppliedCollection || await col("google_user_preferences");
  const existing = await collection.findOne({ user_id: uid }, { session });

  if (!existing) {
    if (expectedVersion !== undefined && expectedVersion !== null) {
      throw selectionError(409, "selection_version_conflict", "Google account selection version conflict");
    }
    const document = {
      user_id: uid,
      integration_id: integrationId,
      provider_subject: subject,
      provider_account_name: accountName,
      selected_at: now,
      validated_at: now,
      version: 1,
      ...(configurationHash && { configuration_hash: configurationHash }),
    };
    try {
      await collection.insertOne(document, { session });
      return document;
    } catch (error) {
      if (isDuplicateKey(error)) throw selectionError(409, "selection_version_conflict", "Google account selection already exists");
      throw error;
    }
  }

  if (expectedVersion === undefined || expectedVersion === null) {
    throw selectionError(428, "selection_version_required", "expectedVersion is required for an existing selection");
  }
  const version = Number(expectedVersion);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw selectionError(409, "selection_version_conflict", "Google account selection version conflict");
  }
  const result = await collection.findOneAndUpdate(
    { user_id: uid, version },
    {
      $set: {
        integration_id: integrationId,
        provider_subject: subject,
        provider_account_name: accountName,
        selected_at: now,
        validated_at: now,
        ...(configurationHash && { configuration_hash: configurationHash }),
      },
      $unset: {
        ...(!configurationHash && { configuration_hash: "" }),
        disconnected_at: "", disconnect_summary: "",
      },
      $inc: { version: 1 },
    },
    { returnDocument: "after", session },
  );
  const updated = result?.value ?? (result?.user_id ? result : null);
  if (updated) return updated;

  if (configurationHash) {
    throw selectionError(409, "selection_version_conflict", "Google account selection version conflict");
  }
  const current = await collection.findOne({ user_id: uid }, { session });
  if (current && current.version === version + 1 && current.integration_id === integrationId &&
      current.provider_subject === subject && current.provider_account_name === accountName) {
    return current;
  }
  throw selectionError(409, "selection_version_conflict", "Google account selection version conflict");
}

export function toSelectionState(selection, canonical) {
  if (!selection) return {
    connected: canonical?.status === "connected",
    integrationId: canonical?.integration?.id || null,
    providerAccountName: null,
    selectionStatus: canonical?.status === "migration_required" ? "migration_required" : "unselected",
    validatedAt: null,
    version: null,
  };
  if (selection.disconnected_at) return {
    connected: canonical?.status === "connected",
    integrationId: canonical?.integration?.id ?? null,
    providerAccountName: null,
    selectionStatus: canonical?.status === "migration_required" ? "migration_required" :
      canonical?.integration ? "revalidation_required" : "disconnected",
    validatedAt: null,
    version: selection.version,
  };
  const sameIdentity = canonical?.integration && canonical.integration.id === selection.integration_id &&
    canonical.integration.provider_subject === selection.provider_subject;
  const workspace = sameIdentity ? googleWorkspace(selection, canonical.integration, selection.provider_account_name) : null;
  return {
    connected: Boolean(sameIdentity),
    integrationId: selection.integration_id,
    providerAccountName: selection.provider_account_name,
    selectionStatus: sameIdentity
      ? (!selection.provider_account_name ? "unselected" : validGoogleDate(selection.validated_at) ? "valid" : "revalidation_required")
      : (canonical?.status === "migration_required" ? "migration_required" : "revalidation_required"),
    validatedAt: selection.validated_at || null,
    version: selection.version,
    ...(workspace && { selectedLocationNames: workspace.location_names, lastLocationId: workspace.last_location_id ?? null }),
  };
}
