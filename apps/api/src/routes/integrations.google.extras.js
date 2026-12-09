// apps/api/src/routes/integrations.google.extras.js
import express from 'express';
import { authenticate } from '../middleware/auth.js';
import { dashboardPeriod, openPerformanceSeries, performanceMetrics } from "../services/googlePerformanceSeries.js";
import { sendError, sendSuccess } from '../utils/apiResponse.js';

const router = express.Router();
const LOCAL_ACCESS_CODES = new Set([
  "timezone_configuration_required",
  "location_timezone_changed",
  "google_disconnected",
  'bad_request',
  'not_found',
  'scope_mismatch',
  'location_ambiguous',
  'location_disabled',
  'invalid_provider_binding',
  'canonical_google_selection_mismatch',
]);

function isGoogleAuthFailure(e) {
  const status = Number(e?.status || 0);
  const body = e?.body || {};
  const providerCode = Number(body?.error?.code || 0);
  const providerStatus = String(body?.error?.status || '').toUpperCase();
  const providerMessage = String(body?.error?.message || e?.message || '').toLowerCase();

  if (status === 401 || providerCode === 401 || providerStatus === 'UNAUTHENTICATED') {
    return true;
  }

  if (
    status === 403 &&
    (
      providerStatus === 'PERMISSION_DENIED' ||
      providerMessage.includes('permission') ||
      providerMessage.includes('scope') ||
      providerMessage.includes('access denied')
    )
  ) {
    return true;
  }

  return false;
}

function sendGoogleFailure(res, e, fallbackCode = 'google_error') {
  const upstreamStatus = Number(e?.status || 502);

  if (e?.code === 'reauth_required' || isGoogleAuthFailure(e)) {
    const reason = upstreamStatus === 403 ? 'permission_denied' : 'access_revoked';
    return sendError(res, {
      statusCode: 409,
      message: 'Google connection expired, revoked, or no longer has access. Please reconnect Google.',
      errors: [{
        code: 'reauth_required',
        message: 'Google connection expired, revoked, or no longer has access. Please reconnect Google.',
        details: { provider: 'google', reason },
      }],
    });
  }

  console.error('[google] provider request failed', e?.code || e?.status);
  return sendError(res, {
    statusCode: 502,
    message: 'Google request failed',
    errors: [{
      code: fallbackCode,
      message: 'Google request failed',
    }],
  });
}

function sendAccessFailure(res, e) {
  const status = Number(e?.status || e?.statusCode || 0);
  const code = String(e?.code || '').trim();
  if (!status || status >= 500 || !LOCAL_ACCESS_CODES.has(code)) return false;

  return sendError(res, {
    statusCode: status,
    message: e?.message || e?.code || 'Access denied',
    errors: [{
      code,
      message: e?.message || e?.code || 'Access denied',
    }],
  });
}

export function readPerformanceDateParams(query = {}) {
  return {
    startDate: query.startDate,
    endDate: query.endDate,
  };
}

export async function getPerformanceSeries(req, res, { now = () => new Date(), ...dependencies } = {}) {
  try {
    const userId = req.user.user_id;
    const locationId = req.query.locationId || req.query.location_id;

    if (!locationId) {
      return sendError(res, { statusCode: 400, message: 'locationId required', errors: [{ code: 'bad_request', message: 'locationId required' }] });
    }

    const performance = await openPerformanceSeries({ userId, locationId }, dependencies);
    const range = dashboardPeriod({ ...readPerformanceDateParams(req.query), days: req.query.days }, now(), performance.timezone);
    const plan = performanceMetrics(req.query.metrics);
    const { metrics } = await performance.fetchRange(range, plan);
    return sendSuccess(res, { data: {
      location: performance.location,
      range,
      metrics,
      expanded_metrics_used: plan.expanded,
    }, message: 'Performance series loaded' });
  } catch (e) {
    if (sendAccessFailure(res, e)) return;

    if (e?.code === 'reauth_required') {
      return sendError(res, { statusCode: 409, message: 'Google connection expired/revoked. Please reconnect Google.', errors: [{
          code: 'reauth_required',
          message: 'Google connection expired/revoked. Please reconnect Google.',
          details: { provider: 'google', reason: 'access_revoked' },
        }] });
    }

    if (e?.message === 'google_http_error') {
      return sendGoogleFailure(res, e, 'performance_failed');
    }

    console.error('[google/performance-series] error', e?.code || e?.name);
    return sendError(res, { statusCode: 500, message: 'Unable to load performance series', errors: [{ code: 'server_error', message: 'Unable to load performance series' }] });
  }
}

router.get('/performance-series', authenticate, (req, res) => getPerformanceSeries(req, res));

export default router;
