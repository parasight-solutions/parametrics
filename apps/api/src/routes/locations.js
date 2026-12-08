// apps/api/src/routes/locations.js
import { Router } from "express";
import { col } from "../lib/mongo.js";
import { authenticate } from "../middleware/auth.js";
import {
  getGoogleIntegrationById,
} from "../integrations/google.store.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import { getGoogleSelection } from "../services/googleSelection.js";

const router = Router();

export function selectedLocationFilter(userId, selection, integration) {
  if (!userId || !selection?.validated_at || !Number.isFinite(new Date(selection.validated_at).getTime()) ||
    !Number.isSafeInteger(selection.version) || selection.version < 1 ||
    !/^accounts\/\d+$/.test(selection.provider_account_name) ||
    !integration || integration.id !== selection.integration_id || integration.user_id !== userId ||
    integration.active === false || integration.needs_reauth ||
    !integration.provider_subject || integration.provider_subject !== selection.provider_subject) return null;
  const epoch = integration.connection_epoch ?? 0;
  return {
    user_id: userId, provider: "google", integration_id: selection.integration_id,
    provider_account_name: selection.provider_account_name,
    ...(epoch && { google_connection_epoch: epoch }),
    ...(epoch && { google_suspension: null }),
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
        return sendSuccess(res, { data: { scope: "selected", locations: [], activeIntegrationId: null }, message: "Select a Google account" });
      }
      const list = await locations.find(filter).sort({ updated_at: -1 }).project({ _id: 0 }).toArray();
      return sendSuccess(res, { data: { scope: "selected", locations: list.map(serializeLocationForList),
        activeIntegrationId: selection.integration_id }, message: "Locations loaded" });
  } catch (e) {
    console.error("[locations/list] error", e);
    return sendError(res, { statusCode: 500, message: "Unable to load locations", errors: [{ code: "server_error", message: "Unable to load locations" }] });
  }
});

export default router;
