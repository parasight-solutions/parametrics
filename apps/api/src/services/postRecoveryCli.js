import {
  requireDomainLocationAccess,
} from "./locationFirstDomainAuthorization.js";
import { fenceGoogleWrites } from "./googleConnection.js";

function cliError(code, message = code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function parsePostRecoveryArgs(argv = []) {
  const locationArgs = argv.filter((arg) => arg.startsWith("--location-id="));
  const applyFlags = argv.filter((arg) => arg === "--apply");
  const dryRunFlags = argv.filter((arg) => arg === "--dry-run");
  const known = argv.every((arg) => arg.startsWith("--location-id=") || arg === "--apply" || arg === "--dry-run");
  const locationId = locationArgs[0]?.slice("--location-id=".length).trim();
  if (!known || locationArgs.length !== 1 || !locationId || applyFlags.length > 1 || dryRunFlags.length > 1 || (applyFlags.length && dryRunFlags.length)) {
    throw cliError("invalid_recovery_arguments", "Use exactly one --location-id=<id> and optionally --apply or --dry-run.");
  }
  return { locationId, apply: applyFlags.length === 1 };
}

function validateLocation(location) {
  const fields = [
    "id", "user_id", "integration_id", "provider_account_name", "provider_location_name",
  ];
  if (!location || location.provider !== "google" || fields.some((field) => !String(location[field] || "").trim()) ||
      !/^accounts\/[^/]+$/.test(location.provider_account_name) || !/^locations\/[^/]+$/.test(location.provider_location_name)) {
    throw cliError("recovery_location_scope_incomplete", "The selected location has incomplete Google or tenancy scope.");
  }
}

async function resolveRecoveryLocation(locations, locationId) {
  if (typeof locations.find === "function") {
    const matches = await locations.find({ id: locationId, provider: "google" }).limit(2).toArray();
    if (matches.length > 1) {
      throw cliError("recovery_location_ambiguous", "Multiple Google locations use this ID; recovery requires ownership reconciliation first.");
    }
    return matches[0] || null;
  }
  return locations.findOne({ id: locationId, provider: "google" });
}

export async function runPostRecoveryCli(
  { locationId, apply = false },
  {
    locations, integrations, preferences, getIntegrationById,
    recoverGooglePosts, recoveryDependencies = {}, createFence, env = process.env,
  },
) {
  const location = await resolveRecoveryLocation(locations, locationId);
  if (!location) throw cliError("recovery_location_not_found", "The selected Google location was not found.");
  validateLocation(location);
    await requireDomainLocationAccess({
      domain: "posts", userId: location.user_id, locationId: location.id, provider: "google",
    }, {
      env,
      userAccessOptions: {
        locationsCollection: locations,
        integrationsCollection: integrations,
        preferencesCollection: preferences,
      },
    });
  const integration = await getIntegrationById(location.user_id, location.integration_id);
  if (!integration || integration.id !== location.integration_id || integration.active === false || integration.needs_reauth === true) {
    throw cliError("google_integration_unavailable", "The location's Google integration is unavailable.");
  }
  const fence = createFence?.(location);
  return recoverGooglePosts({ location, integration, apply }, fence ? {
    ...recoveryDependencies,
    posts: apply ? fenceGoogleWrites(recoveryDependencies.posts, fence) : recoveryDependencies.posts,
    beforeRequest: fence.check,
  } : recoveryDependencies);
}
