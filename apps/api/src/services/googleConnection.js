import { col, withMongoTransaction } from "../lib/mongo.js";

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
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw conflict();
  const [preferences, integrations, locations, posts, syncState] = await Promise.all(
    ["google_user_preferences", "integrations", "locations", "posts", "review_sync_state"].map(collection),
  );

  return transaction(async (session) => {
    const selection = await preferences.findOne({ user_id: userId }, { session });
    const integration = await integrations.findOne({ user_id: userId, provider: "google", id: integrationId }, { session });
    if (!selection || selection.integration_id !== integrationId || !integration?.provider_subject ||
        integration.provider_subject !== selection.provider_subject || !/^accounts\/\d+$/.test(selection.provider_account_name)) {
      throw fail("google_identity_selection_mismatch", "Select and verify the Google account before disconnecting.");
    }
    if (selection.disconnected_at && integration.connection_status === "disconnected" &&
        selection.version === expectedVersion + 1) {
      return { connected: false, selectionStatus: "disconnected", version: selection.version, ...selection.disconnect_summary };
    }
    if (selection.version !== expectedVersion || selection.disconnected_at || integration.active === false ||
        !selection.validated_at || !Number.isFinite(new Date(selection.validated_at).getTime())) throw conflict();

    const epoch = connectionEpoch(integration) + 1;
    const scope = {
      user_id: userId, provider: "google", integration_id: integrationId,
      provider_account_name: selection.provider_account_name,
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
    const integrationWrite = await integrations.updateOne({
      _id: integration._id, connection_epoch: epochFilter(epoch - 1),
    }, {
      $set: { connection_status: "disconnected", connection_epoch: epoch, active: false, is_active: false, disconnected_at: now, updated_at: now },
      $unset: { secrets_json: "", needs_reauth: "", reauth_details: "", reauth_reason: "" },
    }, { session });
    const summary = { locationsSuspended: suspended.modifiedCount, postsPaused: paused.modifiedCount, publishUncertain: potentiallySent.modifiedCount };
    const preferenceWrite = await preferences.updateOne({ user_id: userId, version: expectedVersion }, {
      $set: { disconnected_at: now, disconnect_summary: summary },
      $unset: { validated_at: "", configuration_hash: "" }, $inc: { version: 1 },
    }, { session });
    if (integrationWrite.matchedCount !== 1 || preferenceWrite.matchedCount !== 1) throw conflict();
    return { connected: false, selectionStatus: "disconnected", version: expectedVersion + 1, ...summary };
  });
}

// A write to the selection serializes a local operation with disconnect, account changes,
// and configuration. Provider calls run outside MongoDB transactions and are never replayed by them.
export function googleWorkFence(location, { collection = col, transaction = withMongoTransaction, selectionVersion, requireTransaction = false } = {}) {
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
    const preferenceFilter = {
      user_id, integration_id, provider_account_name, provider_subject: integration.provider_subject,
      disconnected_at: null, validated_at: { $ne: null },
      ...(selectionVersion !== undefined && { version: selectionVersion }),
    };
    if (!lock) {
      if (!await preferences.findOne(preferenceFilter, { session }) ||
          !await integrations.findOne(integrationFilter, { session })) throw disconnectedError();
      return;
    }
    const result = await preferences.updateOne(preferenceFilter, { $inc: { google_work_fence: 1 } }, { session });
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
        await validate();
        return work(undefined);
      }
    },
  };
}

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
