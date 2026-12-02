// apps/api/src/services/ownership.js
import { col } from "../lib/mongo.js";
import { normalizeApiError, sendError } from "../utils/apiResponse.js";

function cleanStr(value, max = 500) {
    const v = String(value ?? "").trim();
    if (!v) return "";
    return v.length > max ? v.slice(0, max) : v;
}

function makeError(status, code, message, data = null) {
    const err = new Error(message || code);
    err.status = status;
    err.code = code;
    err.data = data;
    return err;
}

export function toApiError(res, err, defaults = {}) {
    const normalizedDefaults = typeof defaults === "string"
        ? { code: defaults }
        : defaults;
    const normalized = normalizeApiError(err, normalizedDefaults);
    return sendError(res, normalized);
}

export function ensureLocationTenancy(locationDoc) {
    if (!locationDoc) {
        throw makeError(404, "not_found", "location not found");
    }

    const organizationId = cleanStr(locationDoc.organization_id, 200);
    const clientId = cleanStr(locationDoc.client_id, 200);

    if (!organizationId || !clientId) {
        throw makeError(
            409,
            "location_not_scoped",
            "location is missing organization/client scope"
        );
    }

    return locationDoc;
}

export async function requireOwnedLocation(userId, locationId, opts = {}) {
    const uid = cleanStr(userId, 200);
    const lid = cleanStr(locationId, 200);
    const provider = cleanStr(opts.provider, 100);

    if (!uid || !lid) {
        throw makeError(400, "bad_request", "locationId required");
    }

    const q = { user_id: uid, id: lid };
    if (provider) q.provider = provider;

    const locations = await col("locations");
    const loc = await locations.findOne(q);

    if (!loc) {
        throw makeError(404, "not_found", "location not found");
    }

    return ensureLocationTenancy(loc);
}

export function buildLocationScopeFilter(locationDoc, extra = {}) {
    const loc = ensureLocationTenancy(locationDoc);

    return {
        user_id: loc.user_id,
        organization_id: loc.organization_id,
        client_id: loc.client_id,
        location_id: loc.id,
        ...extra,
    };
}

export function assertDocMatchesLocationScope(doc, locationDoc, entityName = "resource") {
    const loc = ensureLocationTenancy(locationDoc);

    if (!doc) {
        throw makeError(404, "not_found", `${entityName} not found`);
    }

    const docLocationId = cleanStr(doc.location_id, 200);
    const docOrgId = cleanStr(doc.organization_id, 200);
    const docClientId = cleanStr(doc.client_id, 200);

    if (docLocationId !== cleanStr(loc.id, 200)) {
        throw makeError(
            409,
            "scope_mismatch",
            `${entityName} does not match location scope`,
            {
                entity: entityName,
                expected_location_id: loc.id,
                got_location_id: docLocationId || null,
            }
        );
    }

    if (docOrgId !== cleanStr(loc.organization_id, 200)) {
        throw makeError(
            409,
            "scope_mismatch",
            `${entityName} does not match organization scope`,
            {
                entity: entityName,
                expected_organization_id: loc.organization_id,
                got_organization_id: docOrgId || null,
            }
        );
    }

    if (docClientId !== cleanStr(loc.client_id, 200)) {
        throw makeError(
            409,
            "scope_mismatch",
            `${entityName} does not match client scope`,
            {
                entity: entityName,
                expected_client_id: loc.client_id,
                got_client_id: docClientId || null,
            }
        );
    }

    return doc;
}

export async function requireUserLocationAccess(userId, locationId, options = {}) {
    const uid = cleanStr(userId, 200);
    const lid = cleanStr(locationId, 200);
    const provider = cleanStr(options.provider, 100);
    if (!uid) throw makeError(401, "unauthorized", "authenticated user required");
    if (!lid) throw makeError(400, "bad_request", "locationId required");

    const locations = options.locationsCollection || await col("locations");
    const query = { user_id: uid, id: lid };
    if (provider) query.provider = provider;
    let location = null;
    if (typeof locations.find === "function") {
        const matches = await locations.find(query).limit(2).toArray();
        if (matches.length > 1) {
            throw makeError(409, "location_ambiguous", "multiple locations match this user and location ID");
        }
        [location = null] = matches;
    } else {
        location = await locations.findOne(query);
    }
    if (!location) throw makeError(404, "not_found", "location not found");
    if (location.active === false || ["disabled", "deleted", "inactive"].includes(cleanStr(location.status, 40).toLowerCase())) {
        throw makeError(409, "location_disabled", "location is disabled");
    }

    if (options.requireProviderBinding) {
        const integrationId = cleanStr(location.integration_id, 200);
        const accountName = cleanStr(location.provider_account_name, 300);
        const providerLocationName = cleanStr(location.provider_location_name, 500);
        if (!integrationId || !accountName || !providerLocationName) {
            throw makeError(409, "invalid_provider_binding", "location provider binding is incomplete");
        }
        const integrations = options.integrationsCollection || await col("integrations");
        const integration = await integrations.findOne({
            id: integrationId,
            user_id: uid,
            provider: provider || cleanStr(location.provider, 100),
        });
        if (!integration || integration.active === false || integration.needs_reauth === true) {
            throw makeError(409, "invalid_provider_binding", "location provider binding is invalid");
        }

        if (options.requireCanonicalSelection) {
            const preferences = options.preferencesCollection || await col("google_user_preferences");
            const preference = await preferences.findOne({ user_id: uid });
            const validatedAt = preference?.validated_at instanceof Date
                ? preference.validated_at
                : new Date(preference?.validated_at || Number.NaN);
            const validSelection = preference &&
                preference.integration_id === integrationId &&
                preference.provider_account_name === accountName &&
                preference.provider_subject === integration.provider_subject &&
                Number.isSafeInteger(Number(preference.version)) && Number(preference.version) >= 1 &&
                !Number.isNaN(validatedAt.getTime());
            if (!validSelection) {
                throw makeError(409, "canonical_google_selection_mismatch", "location does not match the canonical Google selection");
            }
        }
    }
    return location;
}

export function buildUserLocationScopeFilter(location, extra = {}) {
    const userId = cleanStr(location?.user_id, 200);
    const locationId = cleanStr(location?.id, 200);
    if (!userId || !locationId) throw makeError(409, "location_scope_invalid", "location ownership is incomplete");
    return { user_id: userId, location_id: locationId, ...extra };
}

export function assertResourceMatchesUserLocation(resource, location, entityName = "resource") {
    if (!resource) throw makeError(404, "not_found", `${entityName} not found`);
    const expectedUserId = cleanStr(location?.user_id, 200);
    const expectedLocationId = cleanStr(location?.id, 200);
    const gotUserId = cleanStr(resource.user_id, 200);
    const gotLocationId = cleanStr(resource.location_id, 200);
    if (!expectedUserId || !expectedLocationId || gotUserId !== expectedUserId || gotLocationId !== expectedLocationId) {
        throw makeError(409, "scope_mismatch", `${entityName} does not match user/location scope`);
    }
    return resource;
}
