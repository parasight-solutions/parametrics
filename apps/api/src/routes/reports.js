import { Router } from "express";
import { authenticate } from "../middleware/auth.js";
import { reportComparisonRateLimit } from "../middleware/rateLimit.js";
import { comparisonLocationId, comparisonParameters, openPerformanceSeries } from "../services/googlePerformanceSeries.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";

const accessErrors = {
  timezone_configuration_required: [409, "Set a valid timezone in the Location AI Profile."],
  location_timezone_changed: [409, "The location timezone changed. Reload and try again."],
  bad_request: [400, null],
  not_found: [404, "Location not found"],
  location_disabled: [409, "This location is disabled"],
  location_ambiguous: [409, "This location requires verification"],
  invalid_provider_binding: [409, "Verify the Google connection and location"],
  canonical_google_selection_mismatch: [409, "Verify this location in the selected Google account"],
  google_disconnected: [409, "Reconnect Google and verify this location to continue"],
  google_credentials_changed: [409, "Google credentials changed. Try again"],
};

function comparisonFailure(error) {
  if (Object.hasOwn(accessErrors, error?.code)) {
    const [status, message] = accessErrors[error.code];
    return [status, error.code, message ?? error.message];
  }
  const providerStatus = error?.body?.error?.status;
  if (error?.code === "reauth_required" || error?.status === 401 || error?.status === 403 ||
      ["UNAUTHENTICATED", "PERMISSION_DENIED"].includes(providerStatus)) {
    return [409, "reauth_required", "Reconnect Google to restore access to this location"];
  }
  if (error?.status === 429 || providerStatus === "RESOURCE_EXHAUSTED") {
    return [429, "google_rate_limited", "Google rate-limited the request. Try again shortly"];
  }
  if (["TimeoutError", "AbortError"].includes(error?.name) || error?.status === 504 ||
      error?.code === "ETIMEDOUT") {
    return [504, "google_timeout", "Google did not respond in time"];
  }
  if (error?.status || error?.code === "google_network_error" ||
      ["google_http_error", "http_error"].includes(error?.message)) {
    return [502, "google_performance_failed", "Google could not load performance data for the requested range"];
  }
  return [500, "server_error", "Unable to load performance comparison"];
}

export async function getPerformanceComparison(req, res, { now = () => new Date(), ...dependencies } = {}) {
  try {
    const locationId = comparisonLocationId(req.query);
    const performance = await openPerformanceSeries({
      userId: req.user.user_id, locationId, comparison: true,
    }, dependencies);
    const { first, second, metricPlan } = comparisonParameters(req.query, now(), performance.timezone);
    const firstRange = await performance.fetchRange(first, metricPlan);
    const secondRange = second ? await performance.fetchRange(second, metricPlan) : null;
    return sendSuccess(res, { data: {
      location: performance.location,
      firstRange,
      secondRange,
      expanded_metrics_used: metricPlan.expanded,
    }, message: "Performance comparison loaded" });
  } catch (error) {
    const [statusCode, code, message] = comparisonFailure(error);
    return sendError(res, { statusCode, message, errors: [{ code, message }] });
  }
}

const router = Router();
router.get("/comparison", authenticate, reportComparisonRateLimit, (req, res) => getPerformanceComparison(req, res));

export default router;
