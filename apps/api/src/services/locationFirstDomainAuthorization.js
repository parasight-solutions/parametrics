import {
  assertDocMatchesLocationScope,
  assertResourceMatchesUserLocation,
  buildLocationScopeFilter,
  buildUserLocationScopeFilter,
  requireUserLocationAccess,
} from "./ownership.js";
import { requireOwnedOrganizationLocationAccess } from "./organizationAccess.js";

const FLAGS = Object.freeze({
  posts: "LOCATION_FIRST_POSTS_AUTH_ENABLED",
  reviews: "LOCATION_FIRST_REVIEWS_AUTH_ENABLED",
});

function requireDomain(domain) {
  if (!Object.hasOwn(FLAGS, domain)) throw new Error("invalid_location_first_domain");
  return domain;
}

export function locationFirstDomainAuthorizationEnabled(domain, env = process.env) {
  const flag = FLAGS[requireDomain(domain)];
  return String(env?.[flag] || "false").trim().toLowerCase() === "true";
}

export async function requireDomainLocationAccess(params = {}, dependencies = {}) {
  const domain = requireDomain(params.domain);
  const env = params.env || dependencies.env || process.env;
  if (!locationFirstDomainAuthorizationEnabled(domain, env)) {
    const requireLegacyAccess = dependencies.requireLegacyAccess || requireOwnedOrganizationLocationAccess;
    const result = await requireLegacyAccess({
      userId: params.userId,
      locationId: params.locationId,
      provider: params.provider || "google",
      allowedRoles: params.allowedRoles || [],
    }, dependencies.legacyOptions || {});
    return { ...result, authorizationMode: "organization" };
  }

  const requireUserAccess = dependencies.requireUserAccess || requireUserLocationAccess;
  const location = await requireUserAccess(params.userId, params.locationId, {
    ...(dependencies.userAccessOptions || {}),
    provider: params.provider || "google",
    requireProviderBinding: true,
    requireCanonicalSelection: true,
  });
  return { location, membership: null, authorizationMode: "user_location" };
}

export function buildDomainLocationScope(domain, location, extra = {}, env = process.env) {
  return locationFirstDomainAuthorizationEnabled(domain, env)
    ? buildUserLocationScopeFilter(location, extra)
    : buildLocationScopeFilter(location, extra);
}

export function assertDomainResourceScope(domain, resource, location, entityName = "resource", env = process.env) {
  return locationFirstDomainAuthorizationEnabled(domain, env)
    ? assertResourceMatchesUserLocation(resource, location, entityName)
    : assertDocMatchesLocationScope(resource, location, entityName);
}

export function domainAuthorizationAuditMetadata(access = {}) {
  return access.authorizationMode === "user_location"
    ? { authorization_mode: "user_location" }
    : { membership_role: access.membership?.role || null };
}
