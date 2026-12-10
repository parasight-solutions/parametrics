import {
  assertDomainResourceScope,
  requireDomainLocationAccess,
} from "./locationFirstDomainAuthorization.js";

function authorizationError(code) {
  const error = new Error(code);
  error.code = code;
  error.status = code === "missing_userId" ? 400 : 404;
  return error;
}

export async function authorizePostForPublishing(
  { postId, userId, env = process.env, background = false },
  {
    posts,
    requireUserAccess,
    userAccessOptions,
  } = {},
) {
  const normalizedPostId = String(postId || "").trim();
  const normalizedUserId = String(userId || "").trim();
  if (!normalizedUserId) throw authorizationError("missing_userId");
  if (!normalizedPostId) throw authorizationError("post_not_found");

  const post = await posts.findOne({ id: normalizedPostId, user_id: normalizedUserId });
  if (!post) throw authorizationError("post_not_found");

  const access = await requireDomainLocationAccess({
    domain: "posts",
    userId: normalizedUserId,
    locationId: post.location_id,
    provider: "google",
    background,
  }, {
    env,
    ...(requireUserAccess ? { requireUserAccess } : {}),
    ...(userAccessOptions ? { userAccessOptions } : {}),
  });

  assertDomainResourceScope("posts", post, access.location, "post", env);
  return { post, location: access.location, authorizationMode: access.authorizationMode };
}
