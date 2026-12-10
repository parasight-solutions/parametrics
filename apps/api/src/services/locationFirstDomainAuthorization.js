import {
  assertResourceMatchesUserLocation,
  buildUserLocationScopeFilter,
  requireUserLocationAccess,
} from "./ownership.js";

export async function requireDomainLocationAccess(params = {}, dependencies = {}) {
  const requireUserAccess = dependencies.requireUserAccess || requireUserLocationAccess;
  const location = await requireUserAccess(params.userId, params.locationId, {
    ...(dependencies.userAccessOptions || {}),
    provider: params.provider || "google",
    requireProviderBinding: true,
    requireCanonicalSelection: true,
    ...(params.background && { backgroundGoogleWork: true }),
  });
  return { location, membership: null, authorizationMode: "user_location" };
}

export function buildDomainLocationScope(_domain, location, extra = {}) {
  return buildUserLocationScopeFilter(location, extra);
}

export function assertDomainResourceScope(_domain, resource, location, entityName = "resource") {
  return assertResourceMatchesUserLocation(resource, location, entityName);
}

export function domainAuthorizationAuditMetadata(access = {}) {
  return access.authorizationMode === "user_location"
    ? { authorization_mode: "user_location" }
    : { membership_role: access.membership?.role || null };
}
