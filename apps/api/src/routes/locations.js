// apps/api/src/routes/locations.js
import { Router } from "express";
import { col } from "../lib/mongo.js";
import { authenticate } from "../middleware/auth.js";
import {
  getGoogleIntegrationById,
} from "../integrations/google.store.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import { getGoogleSelection, googleWorkspace, validGoogleDate } from "../services/googleSelection.js";

const router = Router();

export function selectedLocationFilter(userId, selection, integration) {
  if (!userId || selection?.disconnected_at || !selection?.validated_at || !Number.isFinite(new Date(selection.validated_at).getTime()) ||
    !Number.isSafeInteger(selection.version) || selection.version < 1 ||
    !/^accounts\/\d+$/.test(selection.provider_account_name) ||
    !integration || integration.id !== selection.integration_id || integration.user_id !== userId ||
    integration.active === false || integration.connection_status === "disconnected" || integration.needs_reauth ||
    !integration.provider_subject || integration.provider_subject !== selection.provider_subject) return null;
  const epoch = integration.connection_epoch ?? 0;
  const workspace = googleWorkspace(selection, integration, selection.provider_account_name);
  if (Array.isArray(selection.workspaces) && (!validGoogleDate(workspace?.validated_at) ||
      !Array.isArray(workspace.location_names))) return null;
  return {
    user_id: userId, provider: "google", integration_id: selection.integration_id,
    provider_account_name: selection.provider_account_name,
    ...(workspace && { provider_location_name: { $in: workspace.location_names } }),
    ...(epoch ? { google_connection_epoch: epoch } : workspace ? { google_connection_epoch: { $in: [0, null] } } : {}),
    ...(epoch || workspace ? { google_suspension: null } : {}),
    active: { $ne: false }, status: { $nin: ["inactive", "deleted", "disabled"] },
  };
}

export function serializeLocationForList(location) {
  if (!location?.post_sync) return location;
  const safeKeys = [
    "last_success_at", "last_fetched_count", "last_inserted_count",
    "last_updated_count", "last_unchanged_count", "last_missing_count",
    "last_tombstone_skipped_count", "last_conflict_count",
  ];
  const safePostSync = Object.fromEntries(
    safeKeys.filter((key) => Object.prototype.hasOwnProperty.call(location.post_sync, key))
      .map((key) => [key, location.post_sync[key]]),
  );
  return { ...location, post_sync: safePostSync };
}

router.get("/", authenticate, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const locations = await col("locations");
      const selection = await getGoogleSelection(userId);
      const integration = selection && await getGoogleIntegrationById(userId, selection.integration_id);
      const filter = selectedLocationFilter(userId, selection, integration);
      if (!filter) {
        return sendSuccess(res, { data: { scope: "selected", locations: [], activeIntegrationId: selection?.integration_id ?? null }, message: "Select a Google account" });
      }
      const list = await locations.find(filter).sort({ updated_at: -1 }).project({ _id: 0 }).toArray();
      const workspace = googleWorkspace(selection, integration, selection.provider_account_name);
      return sendSuccess(res, { data: { scope: "selected", locations: list.map(serializeLocationForList),
        activeIntegrationId: selection.integration_id,
        ...(workspace && { selectionVersion: selection.version, lastLocationId: workspace.last_location_id ?? null }),
      }, message: "Locations loaded" });
  } catch (e) {
    console.error("[locations/list] error", e);
    return sendError(res, { statusCode: 500, message: "Unable to load locations", errors: [{ code: "server_error", message: "Unable to load locations" }] });
  }
});

router.patch("/active", authenticate, async (req, res) => {
  const userId = req.user.user_id;
  const { locationId, expectedVersion } = req.body ?? {};
  if (typeof locationId !== "string" || !locationId || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    return sendError(res, { statusCode: 400, message: "locationId and expectedVersion are required." });
  }
  const conflict = () => sendError(res, { statusCode: 409, message: "The current Google workspace changed.",
    errors: [{ code: "selection_version_conflict", message: "Refresh the current workspace." }] });
  try {
    const selection = await getGoogleSelection(userId);
    if (selection?.version !== expectedVersion) return conflict();
    const integration = await getGoogleIntegrationById(userId, selection.integration_id);
    const filter = selectedLocationFilter(userId, selection, integration);
    const workspace = filter && googleWorkspace(selection, integration, selection.provider_account_name);
    const location = workspace && await (await col("locations")).findOne({ ...filter, id: locationId });
    if (!location) return conflict();
    const result = await (await col("google_user_preferences")).updateOne({
      user_id: userId, version: expectedVersion,
      workspaces: { $elemMatch: { integration_id: workspace.integration_id,
        provider_account_name: workspace.provider_account_name, provider_subject: workspace.provider_subject } },
    }, { $set: { "workspaces.$.last_location_id": locationId } });
    if (result.matchedCount !== 1) return conflict();
    return sendSuccess(res, { data: { locationId }, message: "Active location saved" });
  } catch {
    return sendError(res, { statusCode: 500, message: "Unable to remember the active location." });
  }
});

export default router;
