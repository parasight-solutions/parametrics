// apps/api/src/services/ownership.js
import { col } from "../lib/mongo.js";
import { normalizeApiError, sendError } from "../utils/apiResponse.js";
import { connectionEpoch, disconnectedError } from "./googleConnection.js";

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
        if (location.google_suspension) throw disconnectedError();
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
        if (integration?.connection_status === "disconnected" ||
            (integration && connectionEpoch(integration) !== (location.google_connection_epoch ?? 0))) {
            throw disconnectedError();
        }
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
                !preference.disconnected_at &&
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
