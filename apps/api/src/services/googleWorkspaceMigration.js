import { createHash } from "node:crypto";
import { usableGoogleIdentity, validGoogleDate, writeGoogleWorkspaceSelection } from "./googleSelection.js";

export async function inspectGoogleWorkspaceMigration(db, userId, { session } = {}) {
  const preferences = await db.collection("google_user_preferences");
  const selection = await preferences.findOne({ user_id: userId }, { session });
  if (Array.isArray(selection?.workspaces)) return { status: "already_migrated" };
  const identities = await (await db.collection("integrations")).find({ user_id: userId, provider: "google" }, {
    session, projection: { id: 1, provider: 1, provider_subject: 1, active: 1, connection_status: 1, needs_reauth: 1, connection_epoch: 1 },
  }).toArray();
  const byId = new Map(identities.map((row) => [row.id, row]));
  if (byId.size !== identities.length) return { status: "blocked", reason: "ambiguous_google_identity" };
  const locations = await db.collection("locations");
  const rows = await locations.find({ user_id: userId, provider: "google" }, {
    session, projection: { id: 1, provider_location_name: 1, provider_account_name: 1, integration_id: 1,
      google_connection_epoch: 1, google_suspension: 1 },
  }).sort({ provider_location_name: 1 }).toArray();
  const names = rows.map((row) => row.provider_location_name);
  if (names.length !== new Set(names).size || new Set(rows.map(({ id }) => id)).size !== rows.length ||
      rows.some((row) => !row.id || !/^locations\/\d+$/.test(row.provider_location_name) ||
        !/^accounts\/\d+$/.test(row.provider_account_name) || !byId.get(row.integration_id)?.provider_subject) ||
      await locations.countDocuments({ provider: "google", provider_location_name: { $in: names } }, { session }) !== names.length) {
    return { status: "blocked", reason: "ambiguous_google_location_binding" };
  }
  const selected = byId.get(selection?.integration_id);
  const hasLegacySelection = Boolean(selection?.integration_id || selection?.provider_account_name || selection?.provider_subject);
  if (selection && (!Number.isSafeInteger(selection.version) || (hasLegacySelection &&
      (!selected || selected.provider_subject !== selection.provider_subject || !/^accounts\/\d+$/.test(selection.provider_account_name))))) {
    return { status: "blocked", reason: "ambiguous_legacy_selection" };
  }
  if (!selection && !identities.length) return { status: "nothing_to_migrate" };

  const workspaces = [];
  for (const row of rows) {
    let workspace = workspaces.find((item) => item.integration_id === row.integration_id &&
      item.provider_account_name === row.provider_account_name);
    if (!workspace) {
      workspace = { integration_id: row.integration_id, provider_subject: byId.get(row.integration_id).provider_subject,
        provider_account_name: row.provider_account_name, location_names: [], validated_at: null };
      workspaces.push(workspace);
    }
    workspace.location_names.push(row.provider_location_name);
  }
  const active = workspaces.find((row) => row.integration_id === selection?.integration_id &&
    row.provider_account_name === selection?.provider_account_name);
  if (active) active.selected_at = selection.selected_at ?? selection.validated_at ?? selection.disconnected_at ?? null;
  if (active && usableGoogleIdentity(selected) && !selection.disconnected_at && validGoogleDate(selection.validated_at)) {
    active.validated_at = selection.validated_at;
  }
  const ordered = active ? [active, ...workspaces.filter((row) => row !== active)] : workspaces;
  const patch = {
    integration_id: selection?.integration_id ?? null,
    provider_subject: selection?.provider_subject ?? null,
    provider_account_name: selection?.provider_account_name ?? null,
    validated_at: active?.validated_at ?? null,
    configuration_hash: null,
    workspaces: ordered,
  };
  const digest = createHash("sha256").update(JSON.stringify([
    db.databaseName, userId, selection?.version ?? null, patch,
    identities.map(({ id, provider_subject, connection_epoch, active, connection_status, needs_reauth }) =>
      [id, provider_subject, connection_epoch, active, connection_status, needs_reauth]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    rows.map(({ id, provider_location_name, google_connection_epoch, google_suspension }) =>
      [id, provider_location_name, google_connection_epoch, google_suspension?.epoch]),
  ])).digest("hex");
  return { status: "ready", digest, patch, selection, summary: {
    identities: identities.length, savedAccounts: ordered.length, locations: rows.length,
    requiresGoogleVerification: ordered.filter((row) => !row.validated_at).length,
    requiresExplicitIdentitySelection: !hasLegacySelection,
  } };
}

export async function applyGoogleWorkspaceMigration(db, userId, digest, session) {
  const audit = await inspectGoogleWorkspaceMigration(db, userId, { session });
  if (audit.status === "already_migrated") return { status: audit.status };
  if (audit.status !== "ready" || audit.digest !== digest) throw new Error("Migration audit changed. Run the dry-run again.");
  const selection = await writeGoogleWorkspaceSelection(await db.collection("google_user_preferences"), audit.selection, userId, audit.patch, session);
  return { status: "applied", version: selection.version, ...audit.summary };
}
