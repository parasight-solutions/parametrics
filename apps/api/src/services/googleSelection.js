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

export async function getGoogleSelection(userId, options = {}) {
  const uid = clean(userId, 200);
  if (!uid) throw selectionError(401, "unauthorized", "authenticated user required");
  const collection = options.collection || await col("google_user_preferences");
  return collection.findOne({ user_id: uid }, { session: options.session });
}

export function resolveCanonicalGoogleIntegration(integrations, selection = null) {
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
  return {
    connected: Boolean(sameIdentity),
    integrationId: selection.integration_id,
    providerAccountName: selection.provider_account_name,
    selectionStatus: sameIdentity ? "valid" : (canonical?.status === "migration_required" ? "migration_required" : "revalidation_required"),
    validatedAt: selection.validated_at || null,
    version: selection.version,
  };
}
