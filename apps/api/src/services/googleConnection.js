import { col, withMongoTransaction } from "../lib/mongo.js";
import { googleLocationInWorkspace, legacyGoogleWorkspaces, writeGoogleWorkspaceSelection } from "./googleSelection.js";

export const GOOGLE_DISCONNECTED = "google_disconnected";
export const connectionEpoch = (document) => document?.connection_epoch ?? 0;
export const epochFilter = (epoch) => epoch === 0 ? { $in: [0, null] } : epoch;
export const locationEpoch = (location) => location?.google_connection_epoch ?? 0;
export const scopedJobId = (id, epoch) => epoch ? `${id}_e${epoch}` : id;
export function assertJobEpoch(location, queuedEpoch) {
  if (locationEpoch(location) !== (queuedEpoch ?? 0)) throw disconnectedError();
}
const fail = (code, message, status = 409) => Object.assign(new Error(message), { code, status });
export const disconnectedError = () => fail(GOOGLE_DISCONNECTED, "Reconnect Google and verify this location to continue.");
const conflict = () => fail("google_disconnect_conflict", "The Google selection changed. Reload Integrations and try again.");
export const isStandaloneTransactionError = (error) =>
  error?.code === 20 && /Transaction numbers are only allowed/i.test(error?.message);

export async function disconnectGoogle({ userId, integrationId, expectedVersion, now = new Date() }, {
  collection = col, transaction = withMongoTransaction,
} = {}) {
  if (typeof integrationId !== "string" || !integrationId.trim()) {
    throw fail("invalid_google_integration", "integrationId is required.", 400);
  }
  if (expectedVersion != null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) throw conflict();
  const [preferences, integrations, locations, posts, syncState] = await Promise.all(
    ["google_user_preferences", "integrations", "locations", "posts", "review_sync_state"].map(collection),
  );

  return transaction(async (session) => {
    const selection = await preferences.findOne({ user_id: userId }, { session });
    const integration = await integrations.findOne({ user_id: userId, provider: "google", id: integrationId }, { session });
    if (!integration?.provider_subject) throw fail("invalid_google_integration", "Google identity not found.", 404);
    const version = selection?.version ?? null;
    if (integration.connection_status === "disconnected") {
      if (version !== expectedVersion && version !== (expectedVersion ?? 0) + 1) throw conflict();
      return { connected: false, selectionStatus: "disconnected", version,
        ...(integration.disconnect_summary || selection?.disconnect_summary) };
    }
    if (version !== (expectedVersion ?? null) || integration.active === false) throw conflict();
    const workspaces = await legacyGoogleWorkspaces(selection, locations, { session });

    const epoch = connectionEpoch(integration) + 1;
    const scope = {
      user_id: userId, provider: "google", integration_id: integrationId,
    };
    const matchedLocations = await locations.find(scope, { session, projection: { id: 1, google_suspension: 1 } }).toArray();
    const ids = matchedLocations.map((row) => row.id);
    if (ids.some((id) => typeof id !== "string" || !id) || new Set(ids).size !== ids.length ||
        await locations.countDocuments({ user_id: userId, id: { $in: ids } }, { session }) !== ids.length) {
      throw fail("google_location_binding_conflict", "An imported location has an ambiguous identity. Resolve it before disconnecting.");
    }
    const suspension = { reason: GOOGLE_DISCONNECTED, epoch, subject: integration.provider_subject, at: now };
    const suspended = await locations.updateMany(scope, {
      $set: { google_suspension: suspension },
      $unset: { "post_sync.operation_id": "", "post_sync.operation_expires_at": "", google_resume: "" },
    }, { session });

    const postScope = { user_id: userId, location_id: { $in: ids } };
    const potentiallySent = await posts.updateMany({
      ...postScope, status: "publishing", publish_dispatch: { $ne: null },
    }, {
      $set: { status: "draft", paused_reason: "google_publish_uncertain", google_paused_epoch: epoch },
      $unset: { publish_attempt_id: "" },
    }, { session });
    const paused = await posts.updateMany({
      ...postScope,
      paused_reason: { $ne: "google_publish_uncertain" },
      $or: [
        { status: { $in: ["scheduled", "queued", "retrying", "publishing"] } },
        { status: "draft", ai_status: { $in: ["pending", "working"] } },
      ],
    }, [{
      $set: {
        paused_reason: GOOGLE_DISCONNECTED, google_paused_epoch: epoch,
        status: { $cond: [{ $in: ["$status", ["queued", "retrying", "publishing"]] }, "draft", "$status"] },
        ai_status: { $cond: [{ $eq: ["$ai_status", "working"] }, "pending", "$ai_status"] },
        publish_attempt_id: "$$REMOVE", ai_generation_attempt_id: "$$REMOVE",
      },
    }], { session });
    await syncState.updateMany({ ...postScope, status: { $in: ["queued", "running"] } }, {
      $set: { status: "paused", paused_reason: GOOGLE_DISCONNECTED }, $unset: { last_run_id: "" },
    }, { session });
    const summary = { locationsSuspended: suspended.modifiedCount, postsPaused: paused.modifiedCount, publishUncertain: potentiallySent.modifiedCount };
    const integrationWrite = await integrations.updateOne({
      _id: integration._id, connection_epoch: epochFilter(epoch - 1),
    }, {
      $set: { connection_status: "disconnected", connection_epoch: epoch, active: false, is_active: false,
        disconnected_at: now, disconnect_summary: summary, updated_at: now },
      $unset: { secrets_json: "", needs_reauth: "", reauth_details: "", reauth_reason: "" },
    }, { session });
    if (integrationWrite.matchedCount !== 1) throw conflict();
    const current = await writeGoogleWorkspaceSelection(preferences, selection, userId, {
      integration_id: selection?.integration_id ?? null,
      ...(selection?.integration_id === integrationId && { validated_at: null, configuration_hash: null }),
      workspaces: workspaces.map((row) => row.integration_id === integrationId ? { ...row, validated_at: null } : row),
    }, session);
    return { connected: false, selectionStatus: "disconnected", version: current.version, ...summary };
  });
}

// A write to the selection serializes a local operation with disconnect, account changes,
// and configuration. Provider calls run outside MongoDB transactions and are never replayed by them.
export function googleWorkFence(location, { collection = col, transaction = withMongoTransaction, selectionVersion, requireTransaction = false, background = false } = {}) {
  const { user_id, id, integration_id, provider_account_name, provider_location_name } = location;
  const epoch = locationEpoch(location);
  const locationFilter = {
    user_id, id, provider: "google", integration_id, provider_account_name, provider_location_name,
    google_connection_epoch: epochFilter(epoch), google_suspension: null,
    active: { $ne: false }, status: { $nin: ["inactive", "disabled", "deleted"] },
  };
  async function validate(session, lock) {
    const preferences = await collection("google_user_preferences");
    const integrations = await collection("integrations");
    const locations = await collection("locations");
    const integrationFilter = {
      user_id, id: integration_id, provider: "google", active: { $ne: false },
      connection_status: { $ne: "disconnected" }, needs_reauth: { $ne: true },
      connection_epoch: epochFilter(epoch),
    };
    const integration = await integrations.findOne(integrationFilter, { session });
    if (!integration?.provider_subject || !await locations.findOne(locationFilter, { session })) throw disconnectedError();
    const preference = await preferences.findOne({ user_id }, { session });
    if ((selectionVersion !== undefined && preference?.version !== selectionVersion) ||
        !googleLocationInWorkspace(preference, integration, location, { background })) throw disconnectedError();
    if (!lock) {
      if (!await integrations.findOne(integrationFilter, { session })) throw disconnectedError();
      return preference;
    }
    const result = await preferences.updateOne({ user_id, version: preference.version },
      { $inc: { google_work_fence: 1 } }, { session });
    if (result.matchedCount !== 1) throw disconnectedError();
  }
  return {
    check: () => validate(),
    async commit(work) {
      try {
        return await transaction(async (session) => {
          await validate(session, true);
          return work(session);
        });
      } catch (error) {
        // Legacy standalone development databases cannot perform a disconnect.
        // Preserve their existing operations only for pre-lifecycle records.
        if (requireTransaction || epoch !== 0 || !isStandaloneTransactionError(error)) throw error;
        const preference = await validate();
        if (Array.isArray(preference.workspaces)) throw error;
        return work(undefined);
      }
    },
  };
}

export const backgroundGoogleWorkFence = (location, options = {}) => googleWorkFence(location, { ...options, background: true });

export function fenceGoogleWrites(collection, fence) {
  if (!fence) return collection;
  const fenced = Object.create(collection);
  for (const [method, optionsIndex] of Object.entries({
    updateOne: 2, updateMany: 2, bulkWrite: 1, deleteOne: 1, findOneAndUpdate: 2,
  })) {
    fenced[method] = (...args) => fence.commit((session) => {
      args[optionsIndex] = { ...args[optionsIndex], session };
      return collection[method](...args);
    });
  }
  for (const method of ["find", "findOne"]) {
    if (collection[method]) fenced[method] = collection[method].bind(collection);
  }
  return fenced;
}
