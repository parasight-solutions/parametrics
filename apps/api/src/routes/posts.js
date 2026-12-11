// apps/api/src/routes/posts.js
import { Router } from "express";
import crypto from "crypto";
import { col } from "../lib/mongo.js";
import { authenticate } from "../middleware/auth.js";
import {
  getGoogleIntegrationById,
  ensureAccessToken,
} from "../integrations/google.store.js";
import {
  createLocalPost,
  deleteLocalPost,
  listAccounts,
  listLocations,
  listLocalPosts,
} from "../integrations/google.js";
import { makeQueue } from "../lib/queues.js";
import {
  generationRateLimit,
  mutationRateLimit,
  syncRateLimit,
} from "../middleware/rateLimit.js";
import {
  toApiError,
} from "../services/ownership.js";
import { auditQueued, auditSuccess } from "../services/auditLog.js";
import {
  buildPostListFilter,
  createKeywordRegex,
  normalizePostListQuery,
  postDateMatch,
  providerFieldsFromGooglePost,
  toIsoPostTimestamp,
} from "../services/postList.js";
import { getPostDetailsForUser } from "../services/postDetails.js";
import {
  createImageUploadMiddleware,
  createPostImageStorage,
  resolvePostImageSource,
  resolvePostUploadConfig,
} from "../services/postImageStorage.js";
import { buildGoogleLocalPostPayload } from "../services/googlePostPayload.js";
import {
  claimPostForPublishing,
  markPostPublished,
} from "../services/postPublishLifecycle.js";
import { authorizePostForPublishing } from "../services/postPublishAuthorization.js";
import { deletePostWithProvider } from "../services/postDeletion.js";
import { buildPostDeletionTombstone, upsertPostDeletionTombstone } from "../services/postDeletionTombstones.js";
import { buildGoogleRecoveryIdentity, syncGooglePosts } from "../services/postSync.js";
import { runManualPostSync } from "../services/manualPostSync.js";
import { parsePostScheduleAt } from "../services/postSchedule.js";
import { checkRecurringPublication, recurrenceWorkIsCurrent } from "../services/scheduledRecurrence.js";
import { assertScheduleTimezone, groupLocationsByTimezone, requireLocationTimezone } from "../services/locationTimezone.js";
import { listDateBounds, readListDateRange } from "../services/listDateRange.js";
import { assertJobEpoch, backgroundGoogleWorkFence, fenceGoogleWrites, GOOGLE_DISCONNECTED, googleWorkFence, locationEpoch, scopedJobId } from "../services/googleConnection.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import {
  assertDomainResourceScope,
  buildDomainLocationScope,
  domainAuthorizationAuditMetadata,
  requireDomainLocationAccess,
} from "../services/locationFirstDomainAuthorization.js";

const router = Router();
const publishQueue = makeQueue("post-publish");
const PUBLISH_JOB_ID = (postId) => `publish_${postId}`;
const LOCATION_READ_ROLES = Object.freeze([
  "owner",
  "admin",
  "manager",
  "viewer",
]);
const LOCATION_OPERATION_ROLES = Object.freeze(["owner", "admin", "manager"]);
const postImageConfig = resolvePostUploadConfig();
const postImageStorage = createPostImageStorage(postImageConfig);
const parsePostImage = createImageUploadMiddleware(postImageConfig);

function requirePostLocationAccess(params, dependencies = {}) {
  return requireDomainLocationAccess({ domain: "posts", ...params }, dependencies);
}

function postScope(location, extra = {}, env = process.env) {
  return buildDomainLocationScope("posts", location, extra, env);
}

function assertPostScope(post, location, env = process.env) {
  return assertDomainResourceScope("posts", post, location, "post", env);
}

function postError(res, statusCode, code, message = code) {
  return sendError(res, { statusCode, message, errors: [{ code, message }] });
}

async function removePublishJob(postId, location) {
  const jobId = scopedJobId(PUBLISH_JOB_ID(postId), locationEpoch(location));
  const j = await publishQueue.getJob(jobId);
  if (j) {
    try {
      await j.remove();
    } catch {}
  }
}

async function enqueuePublishNow({
  postId,
  userId,
  location,
  reason = "manual-publish",
}) {
  const epoch = locationEpoch(location);
  const jobId = scopedJobId(PUBLISH_JOB_ID(postId), epoch);

  const existing = await publishQueue.getJob(jobId);
  if (existing) {
    try {
      await existing.remove();
    } catch {}
  }

  await googleWorkFence(location).check();
  await publishQueue.add(
    reason,
    { postId, userId, ...(epoch && { connectionEpoch: epoch }) },
    {
      jobId,
      attempts: 5,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: 1000,
      removeOnFail: 1000,
    },
  );
}

function normalizeCreateBody(body = {}) {
  const locationId = body.locationId || body.location_id || body.location || "";
  const summary = body.summary || body.text || "";

  const imageUrl = body.imageUrl || body.image_url || null;
  const callToActionUrl =
    body.callToActionUrl || body.call_to_action_url || null;
  const callToActionType =
    body.callToActionType || body.call_to_action_type || null;
  const languageCode = body.languageCode || body.language_code || null;
  const topicType = body.topicType || body.topic_type || null;
  const scheduleAt = body.scheduleAt || body.scheduled_at || null;
  const publishNow =
    typeof body.publishNow === "boolean"
      ? body.publishNow
      : typeof body.publishNow === "string"
        ? body.publishNow.toLowerCase() === "true"
        : !scheduleAt;

  return {
    locationId: String(locationId || ""),
    summary: String(summary || "").trim(),
    imageUrl: imageUrl ? String(imageUrl) : null,
    callToActionUrl: callToActionUrl ? String(callToActionUrl) : null,
    callToActionType: callToActionType ? String(callToActionType).trim() : null,
    languageCode: languageCode ? String(languageCode).trim() : null,
    topicType: topicType ? String(topicType).trim().toUpperCase() : null,
    publishNow,
    scheduleAt: scheduleAt ? String(scheduleAt).trim() : null,
  };
}

async function assertLocationAccessible(accessToken, loc) {
  const acc = String(loc?.provider_account_name || "").trim();
  if (!acc) throw new Error("location_missing_account_name");

  const data = await listAccounts(accessToken, { beforeRequest: googleWorkFence(loc).check });
  const ok = (data?.accounts || []).some((a) => a?.name === acc);

  if (!ok) {
    const e = new Error("account_mismatch");
    e.code = "account_mismatch";
    e.data = { requiredAccount: acc };
    throw e;
  }
}

async function mapLocationsById(userId, locationIds, getCollection = col) {
  const ids = Array.from(new Set((locationIds || []).filter(Boolean)));
  if (!ids.length) return new Map();

  const locations = await getCollection("locations");
  const rows = await locations
    .find(
      { user_id: userId, id: { $in: ids } },
      {
        projection: {
          _id: 0,
          id: 1,
          title: 1,
          name: 1,
          provider_location_name: 1,
          provider_account_name: 1,
          integration_id: 1,
          organization_id: 1,
          client_id: 1,
        },
      },
    )
    .toArray();

  const m = new Map();
  for (const r of rows) {
    m.set(r.id, {
      id: r.id,
      title: r.title || r.name || r.provider_location_name || r.id,
      provider_account_name: r.provider_account_name || null,
      provider_location_name: r.provider_location_name || null,
      integration_id: r.integration_id || null,
      organization_id: r.organization_id || null,
      client_id: r.client_id || null,
    });
  }
  return m;
}

export async function publishPostNow(
  postId,
  { userId = null, attemptId = crypto.randomUUID(), connectionEpoch, env = process.env } = {},
  {
    posts: suppliedPosts, authorize = authorizePostForPublishing,
    checkRecurrence = checkRecurringPublication, createFence = backgroundGoogleWorkFence,
    getIntegration = getGoogleIntegrationById, ensureToken = ensureAccessToken, createPost = createLocalPost,
  } = {},
) {
  const posts = suppliedPosts || await col("posts");
  const { post: existing, location: loc } = await authorize(
    { postId, userId, env, background: true },
    { posts },
  );
  assertJobEpoch(loc, connectionEpoch);
  if (existing.status === "published") return { name: existing.provider_post_name || null };
  const notClaimed = () => Object.assign(new Error("post_publish_not_claimed"), { code: "post_publish_not_claimed", status: 409 });
  if (!["queued", "retrying"].includes(existing.status)) throw notClaimed();
  const fence = createFence(loc);
  const fencedPosts = fenceGoogleWrites(posts, fence);
  if (!await checkRecurrence(fencedPosts, existing, new Date())) throw notClaimed();
  const post = await fence.commit((session) => claimPostForPublishing(posts, {
    postId,
    userId: existing.user_id,
    attemptId,
    session,
  }));
  if (!post) throw notClaimed();
  assertPostScope(post, loc, env);

  const integrationId = loc.integration_id || post.integration_id;
  if (!integrationId) throw new Error("post_location_not_bound");

  const integ = await getIntegration(post.user_id, integrationId);
  if (!integ) throw new Error("no_integration_for_post");

  await fence.check();
  const { access_token } = await ensureToken(integ);

  const providerAccount =
    loc.provider_account_name || post.provider_account_name;
  const providerLocation =
    loc.provider_location_name || post.provider_location_name;
  if (!providerAccount || !providerLocation)
    throw new Error("post_missing_provider_refs");

  const postLifecycleScope = postScope(loc, { id: postId }, env);

  let dispatchReserved = false;
  let providerFields;
  let acknowledgedAt;
  try {
    const payload = buildGoogleLocalPostPayload(post);
    // Recheck after token/network preparation and immediately before the Google request.
    if (!await checkRecurrence(fencedPosts, post, new Date())) throw notClaimed();

    const dispatchFilter = { ...postLifecycleScope, status: "publishing", publish_attempt_id: attemptId };
    const reservation = await fence.commit(async (session) => {
      if (post.recurrence_rule_id && !post.recurrence_user_edited_at) {
        const rules = await col("recurrence_rules");
        if (!await recurrenceWorkIsCurrent(post, new Date(), {
          findOne: (filter) => rules.findOne(filter, { session }),
        }, (location) => requireLocationTimezone(location, { session }))) return null;
      }
      return posts.updateOne(dispatchFilter, {
        $set: { publish_dispatch: { attempt_id: attemptId, at: new Date() } },
      }, { session });
    });
    if (reservation?.matchedCount !== 1) {
      if (!reservation) await checkRecurrence(fencedPosts, post, new Date());
      throw notClaimed();
    }
    dispatchReserved = true;
    await fence.check();
    const created = await createPost(
      access_token,
      providerAccount,
      providerLocation,
      payload,
    );

    providerFields = providerFieldsFromGooglePost(created);
    if (!providerFields.provider_post_name) throw new Error("missing_provider_post_name");
    acknowledgedAt = new Date();
    const updated = await fence.commit((session) => markPostPublished(posts, {
      scope: postLifecycleScope, attemptId, providerFields, now: acknowledgedAt, session,
    }));
    if (!updated) {
      const error = new Error("post_publish_state_changed");
      error.code = "post_publish_state_changed";
      error.status = 409;
      throw error;
    }

    return created;
  } catch (e) {
    if (dispatchReserved) {
      const dispatchFilter = { ...postLifecycleScope, "publish_dispatch.attempt_id": attemptId };
      const definiteRejection = !providerFields && e.status >= 400 && e.status < 500 && e.status !== 408 && e.code !== GOOGLE_DISCONNECTED;
      if (definiteRejection) {
        await posts.updateOne({ ...dispatchFilter, status: "publishing", publish_attempt_id: attemptId }, { $unset: { publish_dispatch: "" } });
      } else {
        await posts.updateOne({ ...dispatchFilter, status: { $in: ["publishing", "draft"] } }, {
          $set: { status: "draft", paused_reason: "google_publish_uncertain",
            ...(acknowledgedAt && {
              "publish_dispatch.acknowledged": providerFields,
              "publish_dispatch.acknowledged_at": acknowledgedAt,
            }) },
          $unset: { publish_attempt_id: "" },
        });
        e.code = "google_publish_uncertain";
      }
    }
    e.postScope = postLifecycleScope;
    throw e;
  }
}

export async function listAuthorizedPostLocations(
  { userId },
  { getCollection = col, env = process.env, requireAccess = requirePostLocationAccess } = {},
) {
  const locationsCollection = await getCollection("locations");
  const locations = await locationsCollection.find(
    { user_id: userId, provider: "google" },
    { projection: { _id: 0 } },
  ).toArray();
  {
    const integrationsCollection = await getCollection("integrations");
    const preferencesCollection = await getCollection("google_user_preferences");
    const allowed = [];
    for (const location of locations) {
      try {
        const access = await requireAccess({
          userId,
          locationId: location.id,
          provider: "google",
        }, {
          userAccessOptions: { locationsCollection, integrationsCollection, preferencesCollection },
        });
        allowed.push(access.location);
      } catch (error) {
        if (![403, 404, 409].includes(Number(error?.status))) throw error;
      }
    }
    return allowed;
  }

}

function toIsoTimestamp(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export async function getPosts(req, res, {
  getCollection = col,
  requireAccess = requirePostLocationAccess,
  listAuthorizedLocations = listAuthorizedPostLocations,
  env = process.env,
} = {}) {
  try {
    const userId = req.user.user_id;
    const { keyword, status, page, perPage } = normalizePostListQuery(
      req.query,
    );
    const dateRange = readListDateRange(req.query);
    const locationId = (req.query.locationId || req.query.location_id || "")
      .toString()
      .trim();

    if (!locationId) {
      return sendSuccess(res, { data: {
        posts: [],
        pagination: { page, perPage, total: 0, totalPages: 0 },
        lastSyncedAt: null,
      }, message: "Posts loaded" });
    }

    let q;
    let dateFilter;
    let authorizedLocationIds;
    let lastSyncedAt = null;
    if (locationId === "all") {
      const authorizedLocations = await listAuthorizedLocations(
        { userId },
        { getCollection, env, requireAccess },
      );
      authorizedLocationIds = authorizedLocations.map((location) => location.id);
      q = { user_id: userId, location_id: { $in: authorizedLocationIds } };
      if (dateRange && authorizedLocationIds.length) {
        const groups = await groupLocationsByTimezone(userId, authorizedLocationIds, { collection: getCollection });
        dateFilter = { $or: Array.from(groups, ([timezone, ids]) => ({
          location_id: { $in: ids },
          ...postDateMatch(listDateBounds(dateRange, timezone)),
        })) };
      }
    } else {
      const { location: loc } = await requireAccess({
        userId,
        locationId,
        provider: "google",
        allowedRoles: LOCATION_READ_ROLES,
      });
      authorizedLocationIds = [loc.id];
      q = postScope(loc, {}, env);
      if (dateRange) {
        const timezone = await requireLocationTimezone(loc, { collection: getCollection });
        dateFilter = postDateMatch(listDateBounds(dateRange, timezone));
      }
      lastSyncedAt = toIsoTimestamp(loc.post_sync?.last_success_at);
    }

    const postsCol = await getCollection("posts");

    let matchingLocationIds = [];
    if (keyword) {
      const locations = await getCollection("locations");
      const locationFilter = {
        user_id: userId,
        id: { $in: authorizedLocationIds },
        $or: [
          { title: createKeywordRegex(keyword) },
          { name: createKeywordRegex(keyword) },
          { provider_location_name: createKeywordRegex(keyword) },
        ],
      };
      const matchingLocations = await locations
        .find(locationFilter, { projection: { _id: 0, id: 1 } })
        .toArray();
      matchingLocationIds = matchingLocations.map((location) => location.id);
    }

    q = buildPostListFilter({
      baseFilter: q,
      keyword,
      status,
      matchingLocationIds,
    });
    if (dateFilter) q = { $and: [q, dateFilter] };

    const skip = (page - 1) * perPage;
    const [total, rows] = await Promise.all([
      postsCol.countDocuments(q),
      postsCol
        .find(q)
        .sort({ created_at: -1, _id: -1 })
        .skip(skip)
        .limit(perPage)
        .toArray(),
    ]);
    const locMap = await mapLocationsById(
      userId,
      rows.map((r) => r.location_id),
      getCollection,
    );

    const posts = rows.map((p) => {
      const loc = locMap.get(p.location_id) || null;
      return {
        id: p.id,
        user_id: p.user_id,
        organization_id: p.organization_id || null,
        client_id: p.client_id || null,
        location_id: p.location_id,
        location: loc
          ? { id: loc.id, title: loc.title }
          : { id: p.location_id, title: p.location_id },
        summary: p.summary,
        image_url: p.image_url || null,
        call_to_action_url: p.call_to_action_url || null,
        status: p.status,
        paused_reason: p.paused_reason || null,
        scheduled_at: p.scheduled_at || null,
        published_at: toIsoPostTimestamp(p.published_at),
        provider_created_at: toIsoPostTimestamp(p.provider_created_at),
        provider_updated_at: toIsoPostTimestamp(p.provider_updated_at),
        integration_id: p.integration_id || null,
        provider_post_name: p.provider_post_name || null,
        provider_post_url: p.provider_post_url || null,
        provider_error: p.provider_error || null,
        created_at: p.created_at,
        updated_at: p.updated_at,
      };
    });

    return sendSuccess(res, { data: {
      posts,
      pagination: {
        page,
        perPage,
        total,
        totalPages: total ? Math.ceil(total / perPage) : 0,
      },
      lastSyncedAt,
    }, message: "Posts loaded" });
  } catch (e) {
    return toApiError(res, e);
  }
}

router.get("/", authenticate, getPosts);

router.get("/provider", authenticate, syncRateLimit, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const locationId = String(req.query.locationId || "").trim();
    if (!locationId) {
      return postError(res, 400, "bad_request", "locationId required");
    }

    const { location: loc } = await requirePostLocationAccess({
      userId,
      locationId,
      provider: "google",
      allowedRoles: LOCATION_READ_ROLES,
    });

    const integrationId = loc.integration_id;
    if (!integrationId) {
      return postError(res, 409, "location_not_bound", "Location is not bound to Google");
    }

    const integ = await getGoogleIntegrationById(userId, integrationId);
    if (!integ) {
      return postError(res, 409, "no_integration_for_location", "Google connection for this location not found");
    }

    const { access_token } = await ensureAccessToken(integ);
    await googleWorkFence(loc).check();
    const data = await listLocalPosts(
      access_token,
      loc.provider_account_name,
      loc.provider_location_name,
      { pageSize: 20 },
    );

    return sendSuccess(res, { data: {
      provider_posts: data?.localPosts || [],
      nextPageToken: data?.nextPageToken || null,
    }, message: "Provider posts loaded" });
  } catch (e) {
    return toApiError(res, e);
  }
});

router.post("/sync", authenticate, syncRateLimit, async (req, res) => {
  try {
    const locations = await col("locations");
    const result = await runManualPostSync(
      { userId: req.user.user_id, locationId: req.body?.locationId },
      {
        locations,
        requireLocationAccess: requirePostLocationAccess,
        getIntegrationById: getGoogleIntegrationById,
        syncGooglePosts,
        createFence: googleWorkFence,
        syncDependencies: {
          posts: await col("posts"),
          tombstones: await col("post_deletion_tombstones"),
          ensureAccessToken,
          listAccounts,
          listLocations,
          listLocalPosts,
        },
      },
    );
    return sendSuccess(res, { data: result, message: "Posts synchronized" });
  } catch (error) {
    return toApiError(res, error);
  }
});

router.get("/:id", authenticate, async (req, res) => {
  try {
    const post = await getPostDetailsForUser(
      {
        userId: req.user.user_id,
        postId: req.params.id,
      },
      {
        posts: await col("posts"),
        requireLocationAccess: requirePostLocationAccess,
        assertScope: (post, location, entityName) =>
          assertDomainResourceScope("posts", post, location, entityName),
      },
    );

    return sendSuccess(res, { data: { post }, message: "Post loaded" });
  } catch (error) {
    return toApiError(res, error);
  }
});

router.post(
  "/",
  authenticate,
  generationRateLimit,
  parsePostImage,
  async (req, res) => {
    let storedImage = null;
    try {
      const userId = req.user.user_id;
      const b = normalizeCreateBody(req.body);

      let scheduledAt = null;
      if (!b.publishNow) {
        try {
          scheduledAt = parsePostScheduleAt(b.scheduleAt);
          if (!scheduledAt) throw new Error("scheduleAt required");
        } catch {
          return postError(
            res,
            400,
            "invalid_schedule_at",
            "scheduleAt must be a future ISO 8601 timestamp with Z or an explicit UTC offset",
          );
        }
      }

      if (!b.locationId) {
        return postError(res, 400, "bad_request", "locationId required");
      }
      if (!b.summary) {
        return postError(res, 400, "bad_request", "summary required");
      }

      const access = await requirePostLocationAccess({
          userId,
          locationId: b.locationId,
          provider: "google",
          allowedRoles: LOCATION_OPERATION_ROLES,
        });
      const { location: loc } = access;
      const authorizationMetadata = domainAuthorizationAuditMetadata(access);
      if (!loc.integration_id) {
        return postError(res, 409, "location_not_bound", "This location is not bound to a Google connection. Re-import locations after connecting Google.");
      }

      try {
        const integ = await getGoogleIntegrationById(
          userId,
          loc.integration_id,
        );
        if (!integ) {
          return postError(res, 409, "no_integration_for_location", "Google connection for this location not found");
        }

        const tokenObj = await ensureAccessToken(integ);
        const accessToken =
          tokenObj?.access_token || tokenObj?.accessToken || tokenObj;

        await assertLocationAccessible(accessToken, loc);
      } catch (e) {
        if (e?.code === "account_mismatch") {
          return postError(res, 409, "account_mismatch", "This location belongs to a different Google account. Switch connection and re-import locations.");
        }
        console.error("[posts/create] Google location check failed", e);
        return postError(res, 500, "server_error", "Unable to validate Google location");
      }

      const imageSource = await resolvePostImageSource({
        file: req.file,
        imageUrl: b.imageUrl,
        storage: postImageStorage,
      });
      storedImage = imageSource.storedFilename
        ? { filename: imageSource.storedFilename }
        : null;
      const resolvedImageUrl = imageSource.imageUrl;

      const id = crypto.randomUUID();
      const now = new Date();

      const doc = {
        id,
        user_id: userId,
        organization_id: loc.organization_id,
        client_id: loc.client_id,
        location_id: loc.id,
        integration_id: loc.integration_id,
        provider_account_name: loc.provider_account_name || null,
        provider_location_name: loc.provider_location_name || null,
        summary: b.summary,
        image_url: resolvedImageUrl,
        call_to_action_url: b.callToActionUrl,
        topic_type: b.topicType || "STANDARD",
        language_code: b.languageCode || "en-US",
        call_to_action_type: b.callToActionType || null,
        status: b.publishNow ? "queued" : "scheduled",
        scheduled_at: b.publishNow ? null : scheduledAt,
        ai_status: "done",
        ai_error: null,
        ai_generated_at: now,
        provider_post_name: null,
        provider_error: null,
        created_at: now,
        updated_at: now,
      };

      const posts = await col("posts");
      const scheduleTimezone = b.publishNow ? undefined : req.body?.scheduleTimezone;
      await googleWorkFence(loc, { requireTransaction: scheduleTimezone !== undefined }).commit(async (session) => {
        await assertScheduleTimezone(loc, scheduleTimezone, session);
        return posts.insertOne(doc, { session });
      });

      if (b.publishNow) {
        await enqueuePublishNow({
          location: loc,
          postId: id,
          userId,
          reason: "manual-publish",
        });
        await auditQueued(req, "post.publish.queue", {
          target_type: "post",
          target_id: id,
          organization_id: loc.organization_id,
          client_id: loc.client_id,
          location_id: loc.id,
          provider: "google",
          metadata: {
            reason: "manual-publish",
            ...authorizationMetadata,
          },
        });
      } else {
        await removePublishJob(id, loc);
      }

      await auditSuccess(req, "post.create", {
        target_type: "post",
        target_id: id,
        organization_id: loc.organization_id,
        client_id: loc.client_id,
        location_id: loc.id,
        provider: "google",
        metadata: {
          status: doc.status,
          publishNow: b.publishNow,
          ...authorizationMetadata,
        },
      });

      return sendSuccess(res, { data: {
        post: {
          ...doc,
          location: {
            id: loc.id,
            title:
              loc.title || loc.name || loc.provider_location_name || loc.id,
          },
        },
      }, message: "Post created" });
    } catch (e) {
      if (storedImage?.filename)
        await postImageStorage
          .deleteImage(storedImage.filename)
          .catch(() => {});
      if (
        [
          "unsupported_image_type",
          "invalid_image_url",
          "image_url_must_be_public_https",
          "image_url_not_public",
          "missing_file",
        ].includes(e?.code)
      ) {
        return postError(res, 400, e.code, e.message);
      }
      if (e?.code === "image_too_large") {
        return postError(res, 413, e.code, e.message);
      }
      return toApiError(res, e);
    }
  },
);

router.patch("/:id", authenticate, generationRateLimit, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const id = String(req.params.id || "");
    const posts = await col("posts");

    const post = await posts.findOne({ id, user_id: userId });
    if (post?.publish_dispatch) return postError(res, 409, "google_publish_uncertain", "Confirm the post outcome on Google before making changes.");
    if (!post) {
      return postError(res, 404, "not_found", "post not found");
    }

    const access = await requirePostLocationAccess({
        userId,
        locationId: post.location_id,
        provider: "google",
        allowedRoles: LOCATION_OPERATION_ROLES,
      });
    const { location: loc } = access;
    const authorizationMetadata = domainAuthorizationAuditMetadata(access);
    assertPostScope(post, loc);

    if (post.status === "publishing" || (post.recurrence_rule_id && post.status === "deleting")) {
      return postError(res, 409, "conflict", `post is ${post.status}; cannot edit now`);
    }

    if (post.status === "published") {
      return postError(res, 409, "conflict", "published posts cannot be edited");
    }

    const body = req.body || {};
    const summary = body.summary ?? body.text;
    const publishNow =
      typeof body.publishNow === "boolean" ? body.publishNow : undefined;
    const scheduleAtRaw = body.scheduleAt ?? body.scheduled_at;

    const $set = { updated_at: new Date() };

    if (typeof summary === "string") $set.summary = summary.trim();

    let enqueue = false;

    if (publishNow === true) {
      $set.status = "queued";
      $set.scheduled_at = null;
      $set.provider_error = null;
      enqueue = true;
    } else if (scheduleAtRaw !== undefined) {
      if (scheduleAtRaw) {
        let dt;
        try {
          dt = parsePostScheduleAt(scheduleAtRaw);
        } catch {
          return postError(
            res,
            400,
            "invalid_schedule_at",
            "scheduleAt must be a future ISO 8601 timestamp with Z or an explicit UTC offset",
          );
        }
        $set.status = "scheduled";
        $set.scheduled_at = dt;
      } else {
        $set.status = "queued";
        $set.scheduled_at = null;
        $set.provider_error = null;
        enqueue = true;
      }
    }

    const postLifecycleScope = postScope(loc, { id });

    if (post.recurrence_rule_id) {
      const content = $set.summary ?? post.summary;
      if (!content?.trim() || content.trim() === "(Generating content...)") {
        return postError(res, 409, "recurrence_content_not_ready", "Generate or enter post content before editing its schedule.");
      }
      Object.assign($set, {
        recurrence_user_edited_at: $set.updated_at, recurrence_superseded_at: null,
        auto_publish_at: null, ai_status: "done", ai_generation_attempt_id: null,
      });
      if (publishNow !== true && scheduleAtRaw === undefined && !post.recurrence_user_edited_at) {
        Object.assign($set, { status: "draft", scheduled_at: null });
      }
    }

    const editScope = { ...postLifecycleScope, status: post.status, publish_dispatch: null };
    const scheduleTimezone = $set.status === "scheduled" ? body.scheduleTimezone : undefined;
    const write = await googleWorkFence(loc, { requireTransaction: scheduleTimezone !== undefined }).commit(async (session) => {
      await assertScheduleTimezone(loc, scheduleTimezone, session);
      return posts.updateOne(editScope, {
        $set,
        ...($set.status && { $unset: { paused_reason: "", google_paused_epoch: "" } }),
      }, { session });
    });
    if (write.matchedCount !== 1) {
      return postError(res, 409, "conflict", "The post changed while editing. Reload the post and try again.");
    }

    const updated = await posts.findOne(postLifecycleScope, { projection: { _id: 0 } });

    if (updated.status === "queued") {
      await enqueuePublishNow({ postId: id, userId, location: loc, reason: "edit-publish" });
      await auditQueued(req, "post.publish.queue", {
        target_type: "post",
        target_id: id,
        organization_id: loc.organization_id,
        client_id: loc.client_id,
        location_id: loc.id,
        provider: "google",
        metadata: { reason: "edit-publish", ...authorizationMetadata },
      });
    } else {
      await removePublishJob(id, loc);
    }

    await auditSuccess(req, "post.update", {
      target_type: "post",
      target_id: id,
      organization_id: loc.organization_id,
      client_id: loc.client_id,
      location_id: loc.id,
      provider: "google",
      metadata: {
        status: updated.status,
        queued: updated.status === "queued",
        ...authorizationMetadata,
      },
    });

    return sendSuccess(res, { data: { post: updated }, message: "Post updated" });
  } catch (e) {
    return toApiError(res, e);
  }
});

router.post(
  "/:id/retry",
  authenticate,
  generationRateLimit,
  async (req, res) => {
    try {
      const userId = req.user.user_id;
      const id = String(req.params.id || "");
      const posts = await col("posts");

      const post = await posts.findOne({ id, user_id: userId });
      if (post?.publish_dispatch) return postError(res, 409, "google_publish_uncertain", "Confirm the post outcome on Google before retrying.");
      if (!post) {
        return postError(res, 404, "not_found", "post not found");
      }

      const access = await requirePostLocationAccess({
          userId,
          locationId: post.location_id,
          provider: "google",
          allowedRoles: LOCATION_OPERATION_ROLES,
        });
      const { location: loc } = access;
      const authorizationMetadata = domainAuthorizationAuditMetadata(access);
      assertPostScope(post, loc);

      if (post.status !== "failed") {
        return postError(res, 409, "conflict", "only failed posts can be retried");
      }

      const rebind = {};
      if (loc?.integration_id) rebind.integration_id = loc.integration_id;
      if (loc?.provider_account_name)
        rebind.provider_account_name = loc.provider_account_name;
      if (loc?.provider_location_name)
        rebind.provider_location_name = loc.provider_location_name;
      if (!post.topic_type) rebind.topic_type = "STANDARD";
      if (!post.language_code) rebind.language_code = "en-US";

      const postLifecycleScope = postScope(loc, { id });

      const queued = await googleWorkFence(loc).commit((session) => posts.updateOne({
        ...postLifecycleScope, status: "failed", publish_dispatch: null,
      }, {
        $set: {
          status: "queued",
          provider_error: null,
          updated_at: new Date(),
          ...rebind,
        },
        $unset: {
          provider_error_detail: "",
        },
      }, { session }));
      if (!queued.matchedCount) return postError(res, 409, "conflict", "The post changed while retrying.");

      await enqueuePublishNow({ postId: id, userId, location: loc, reason: "manual-retry" });

      await auditQueued(req, "post.retry", {
        target_type: "post",
        target_id: id,
        organization_id: loc.organization_id,
        client_id: loc.client_id,
        location_id: loc.id,
        provider: "google",
        metadata: { reason: "manual-retry", ...authorizationMetadata },
      });

      return sendSuccess(res, { data: { ok: true }, message: "Post retry queued" });
    } catch (e) {
      return toApiError(res, e);
    }
  },
);

router.delete("/:id", authenticate, mutationRateLimit, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const id = String(req.params.id || "");
    const posts = await col("posts");

    const post = await posts.findOne({ id, user_id: userId });
    if (post?.publish_dispatch) return postError(res, 409, "google_publish_uncertain", "Confirm the post outcome on Google before deleting.");
    if (!post) {
      return postError(res, 404, "not_found", "post not found");
    }

    const access = await requirePostLocationAccess({
        userId,
        locationId: post.location_id,
        provider: "google",
        allowedRoles: LOCATION_OPERATION_ROLES,
      });
    const { location: loc } = access;
    const authorizationMetadata = domainAuthorizationAuditMetadata(access);
    assertPostScope(post, loc);

    const fence = googleWorkFence(loc);
    const deletion = await deletePostWithProvider(
      { post, location: loc, userId, scope: postScope(loc, { id }) },
      {
        posts: fenceGoogleWrites(posts, fence),
        removePublishJob: (postId) => removePublishJob(postId, loc),
        getIntegrationById: getGoogleIntegrationById,
        ensureAccessToken,
        deleteLocalPost,
        beforeProviderRequest: fence.check,
        persistTombstone: async ({ post: claimed, providerOutcome, deletedAt }) => {
          const document = buildPostDeletionTombstone({
            post: claimed, location: loc, userId, providerOutcome, deletedAt,
          });
          return upsertPostDeletionTombstone(fenceGoogleWrites(await col("post_deletion_tombstones"), fence), document);
        },
        removeRecoveryImport: async ({ post: claimed }) => {
          const identity = buildGoogleRecoveryIdentity({
            locationId: loc.id,
            providerPostName: claimed.provider_post_name,
          });
          await fenceGoogleWrites(posts, fence).deleteOne({
            _id: identity.mongoId,
            provider_post_name: claimed.provider_post_name,
            ...postScope(loc),
            integration_id: loc.integration_id,
            origin: "google_imported",
            status: "published",
          });
        },
      },
    );

    await auditSuccess(req, "post.delete", {
      target_type: "post",
      target_id: id,
      organization_id: loc.organization_id,
      client_id: loc.client_id,
      location_id: loc.id,
      provider: "google",
      metadata: { ...authorizationMetadata, remote: deletion.remote },
    });

    return sendSuccess(res, { data: deletion, message: "Post deleted" });
  } catch (e) {
    return toApiError(res, e);
  }
});

export default router;
