// apps/api/src/routes/integrations.google.js
import { Router } from 'express'
import crypto from 'crypto'
import { signJwt, verifyJwt } from '../lib/jwt.js'
import { col } from '../lib/mongo.js'
import { encJson, decJson } from '../lib/crypto.js'
import {
  listGoogleIntegrations,
  setActiveGoogleIntegration,
  getGoogleIntegrationBySubject,
  getActiveGoogleIntegration,
  upsertGoogleIntegration,
  ensureAccessToken,
  getGoogleIntegrationById
} from '../integrations/google.store.js'
import {
  listAccounts,
  listLocations,
  fetchPerformance,
  listLocationMedia
} from '../integrations/google.js'
import { authenticate } from '../middleware/auth.js'
import { mutationRateLimit, oauthRateLimit, syncRateLimit } from '../middleware/rateLimit.js'
import { ensureGoogleIntegrationIndexes } from "../integrations/google.indexes.js";
import { auditFailure, auditSuccess } from "../services/auditLog.js";
import { requireOwnedOrganizationLocationAccess } from "../services/organizationAccess.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import {
  getGoogleSelection,
  resolveCanonicalGoogleIntegration,
  saveGoogleSelection,
  toSelectionState,
} from "../services/googleSelection.js";

const router = Router()
const LOCATION_READ_ROLES = Object.freeze(["owner", "admin", "manager", "viewer"]);
const LOCAL_ACCESS_CODES = new Set([
  "bad_request",
  "not_found",
  "location_not_scoped",
  "organization_membership_required",
  "organization_role_required",
  "organization_scope_required",
  "scope_mismatch",
  "selection_version_required",
  "selection_version_conflict",
  "invalid_google_integration",
  "invalid_google_account",
  "google_identity_migration_required",
]);

// --- Google OAuth constants ---
const AUTH_BASE = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo'
const SCOPES = [
  'https://www.googleapis.com/auth/business.manage',
  'openid', 'email', 'profile'
].join(' ')

function reqOrigin(req) {
  const host = req.get('x-forwarded-host') || req.get('host');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  return `${proto}://${host}`;
}

function sendAccessFailure(res, err) {
  const status = Number(err?.status || err?.statusCode || 0);
  const code = String(err?.code || "").trim();
  if (!status || status >= 500 || !LOCAL_ACCESS_CODES.has(code)) return false;

  return sendError(res, {
    statusCode: status,
    message: err?.message || err?.code || "Access denied",
    errors: [{
      code,
      message: err?.message || err?.code || "Access denied",
    }],
  });
}

function googleError(res, statusCode, code, message, reason) {
  const entry = { code, message };
  if (reason) entry.details = { provider: "google", reason };
  return sendError(res, { statusCode, message, errors: [entry] });
}

// Prefer env for prod, but in dev compute from actual request host+port (prevents 5000 vs 5050 mismatch)
function computeRedirectUri(req) {
  return process.env.GOOGLE_REDIRECT_URI || `${reqOrigin(req)}/api/v1/integrations/google/callback`;
}

function postConnectRedirect() {
  return process.env.GOOGLE_POST_CONNECT_REDIRECT || 'http://localhost:3000/integrations/google/connected';
}

function decodeJwtPayload(idToken) {
  try {
    const parts = String(idToken || '').split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const json = Buffer.from(b64 + pad, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url, options = {}, ms = 15000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ac.signal });
  } finally {
    clearTimeout(t);
  }
}

function normalizeAccount(a) {
  const accountId = (a?.name || "").split("/").pop() || null
  return {
    name: a?.name || null,                // accounts/123
    accountId,
    accountName: a?.accountName || null,  // display name
    type: a?.type || null,
    role: a?.role || null,
    state: a?.state || null,
    verified: a?.verificationState || null,
  }
}

function formatAddress(addr) {
  if (!addr) return null
  const parts = [
    ...(addr.addressLines || []),
    addr.locality,
    addr.administrativeArea,
    addr.postalCode,
    addr.regionCode,
  ].filter(Boolean)
  return parts.join(", ")
}

function normalizeLocation(loc) {
  const locationId = (loc?.name || "").split("/").pop() || null // locations/XXXX
  const primaryPhone =
    loc?.phoneNumbers?.primaryPhone ||
    loc?.phoneNumbers?.additionalPhones?.[0] ||
    null

  return {
    name: loc?.name || null, // locations/xxxx
    locationId,
    title: loc?.title || null,
    storeCode: loc?.storeCode || null,
    websiteUri: loc?.websiteUri || null,
    primaryPhone,
    address: formatAddress(loc?.storefrontAddress),
    mapsUri: loc?.metadata?.mapsUri || null,
    placeId: loc?.metadata?.placeId || null,
    openInfo: loc?.openInfo || null,
  }
}

function normalizeAccountResourceName(v) {
  const s = String(v || "").trim();
  if (!s) return null;

  // valid formats
  if (/^accounts\/\d+$/.test(s)) return s;        // accounts/123
  if (/^\d+$/.test(s)) return `accounts/${s}`;   // 123

  const e = new Error(`accountName must be "accounts/<id>". You passed: "${s}". Use GET /accounts and pass the "name" field.`);
  e.http_status = 400;
  e.code = "bad_request";
  throw e;
}

export function normalizeSelectedAccountResourceName(value) {
  const accountName = String(value || "").trim();
  if (!/^accounts\/\d+$/.test(accountName)) {
    throw Object.assign(new Error('providerAccountName must match "accounts/<id>"'), { status: 400, code: "invalid_google_account" });
  }
  return accountName;
}

async function selectionContext(userId) {
  const [selection, integrations] = await Promise.all([
    getGoogleSelection(userId),
    listGoogleIntegrations(userId),
  ]);
  return { selection, canonical: resolveCanonicalGoogleIntegration(integrations, selection), integrations };
}

export function locationFirstSelectionEnabled(env = process.env) {
  return String(env.LOCATION_FIRST_GOOGLE_SELECTION_ENABLED || "false").trim().toLowerCase() === "true";
}

export async function resolveSelectedLocationScope(userId, suppliedAccountName, suppliedIntegrationId, dependencies = {}) {
  const getSelection = dependencies.getSelection || getGoogleSelection;
  const getIntegration = dependencies.getIntegration || getGoogleIntegrationById;
  const ensureToken = dependencies.ensureToken || ensureAccessToken;
  const fetchAccounts = dependencies.fetchAccounts || listAccounts;
  const selection = await getSelection(userId);
  if (!selection) throw Object.assign(new Error("Select a Google Business Profile account first"), { status: 409, code: "google_selection_required" });
  if (suppliedAccountName && normalizeAccountResourceName(suppliedAccountName) !== selection.provider_account_name) {
    throw Object.assign(new Error("Supplied account does not match the selected Google account"), { status: 409, code: "google_account_selection_mismatch" });
  }
  if (suppliedIntegrationId && String(suppliedIntegrationId) !== selection.integration_id) {
    throw Object.assign(new Error("Supplied integration does not match the selected Google identity"), { status: 409, code: "google_identity_selection_mismatch" });
  }
  const integration = await getIntegration(userId, selection.integration_id);
  if (!integration || integration.active === false || integration.needs_reauth === true || integration.provider_subject !== selection.provider_subject) {
    throw Object.assign(new Error("Selected Google identity requires revalidation"), { status: 409, code: "google_selection_revalidation_required" });
  }
  const { access_token } = await ensureToken(integration);
  const accounts = await fetchAccounts(access_token);
  if (!(accounts?.accounts || []).some((account) => account?.name === selection.provider_account_name)) {
    throw Object.assign(new Error("Selected Google account is no longer accessible"), { status: 409, code: "google_selection_revalidation_required" });
  }
  return { accountName: selection.provider_account_name, integrationId: integration.id, access_token, integ: integration };
}

export function selectProviderLocationsForImport(providerLocations, body, locationFirst) {
  const rows = Array.isArray(providerLocations) ? providerLocations : [];
  if (!locationFirst) return rows;
  if (body?.importAll === true) return rows;
  const names = Array.isArray(body?.locationNames)
    ? new Set(body.locationNames.map((value) => String(value || "").trim()).filter(Boolean))
    : new Set();
  if (!names.size) {
    throw Object.assign(new Error("locationNames or importAll=true is required"), { status: 400, code: "google_location_import_scope_required" });
  }
  return rows.filter((location) => names.has(location?.name));
}

export async function upsertSelectedLocationAtomic({ collection, identity, document, newId, now = new Date() }) {
  const filter = {
    ...identity,
    $and: [
      { $or: [{ integration_id: document.integration_id }, { integration_id: { $exists: false } }, { integration_id: null }, { integration_id: "" }] },
      { $or: [{ provider_account_name: document.provider_account_name }, { provider_account_name: { $exists: false } }, { provider_account_name: null }, { provider_account_name: "" }] },
    ],
  };
  try {
    const result = await collection.updateOne(
      filter,
      { $set: document, $setOnInsert: { id: newId, created_at: now } },
      { upsert: true },
    );
    if (Number(result?.upsertedCount || 0) > 0 || result?.upsertedId) return "inserted";
    if (Number(result?.matchedCount || 0) > 0) return "updated";
    return "conflict";
  } catch (error) {
    if (Number(error?.code) === 11000) return "conflict";
    throw error;
  }
}

router.get("/selection", authenticate, syncRateLimit, async (req, res) => {
  try {
    const userId = String(req.user?.user_id || "").trim();
    const { selection, canonical } = await selectionContext(userId);
    const state = {
      ...toSelectionState(selection, canonical),
      identityEmail: canonical.integration?.provider_email || null,
      locationFirstDiscovery: locationFirstSelectionEnabled(),
      locationFirstRecurrence: String(process.env.LOCATION_FIRST_AI_RECURRENCE_ENABLED || "").trim().toLowerCase() === "true",
      locationFirstReports: String(process.env.LOCATION_FIRST_REPORTS_ENABLED || "").trim().toLowerCase() === "true",
    };
    if (selection && state.selectionStatus === "valid") {
      try {
        const { access_token } = await ensureAccessToken(canonical.integration);
        const accounts = await listAccounts(access_token);
        if (!(accounts?.accounts || []).some((account) => account?.name === selection.provider_account_name)) {
          state.selectionStatus = "revalidation_required";
        }
      } catch {
        state.connected = false;
        state.selectionStatus = "revalidation_required";
      }
    }
    return sendSuccess(res, {
      data: state,
      message: "Google account selection loaded",
    });
  } catch (error) {
    if (sendAccessFailure(res, error)) return;
    console.error("[integrations.google/selection:get] failed", error?.code || error?.message || error);
    return googleError(res, 500, "selection_load_failed", "Unable to load Google account selection");
  }
});

router.put("/selection", authenticate, mutationRateLimit, async (req, res) => {
  try {
    const userId = String(req.user?.user_id || "").trim();
    const integrationId = String(req.body?.integrationId || "").trim();
    const accountName = normalizeSelectedAccountResourceName(req.body?.providerAccountName);
    if (!integrationId || !accountName) {
      return googleError(res, 400, "bad_request", "integrationId and providerAccountName are required");
    }
    const { canonical } = await selectionContext(userId);
    if (canonical.status === "migration_required") {
      return googleError(res, 409, "google_identity_migration_required", "Multiple Google identities require explicit migration");
    }
    const integration = await getGoogleIntegrationById(userId, integrationId);
    if (!integration || integration.active === false || integration.needs_reauth === true) {
      return googleError(res, 403, "invalid_google_integration", "Google integration is not available to this user");
    }
    const { access_token } = await ensureAccessToken(integration);
    const accounts = await listAccounts(access_token);
    if (!(accounts?.accounts || []).some((account) => account?.name === accountName)) {
      return googleError(res, 403, "google_account_not_accessible", "Google account is not accessible through this identity");
    }
    const selection = await saveGoogleSelection({
      userId,
      integration,
      providerAccountName: accountName,
      expectedVersion: req.body?.expectedVersion,
    });
    return sendSuccess(res, {
      data: toSelectionState(selection, { status: "connected", integration }),
      message: "Google account selection saved",
    });
  } catch (error) {
    if (sendAccessFailure(res, error)) return;
    const status = Number(error?.status || error?.http_status || 0);
    if (status >= 400 && status < 500) {
      return googleError(res, status, error?.code || "bad_request", error?.message || "Unable to save Google account selection");
    }
    console.error("[integrations.google/selection:put] failed", error?.code || error?.message || error);
    return googleError(res, 502, "selection_save_failed", "Unable to validate or save Google account selection");
  }
});

// Map accountName ("accounts/..") -> integration doc (for multi-connection support)
const ACCOUNT_TO_INTEG_CACHE = new Map(); // userId -> { ts, map: Map(accountName -> integrationId) }
const ACCOUNT_TO_INTEG_TTL_MS = 60_000;

async function pickIntegrationForAccount(userId, accountName) {
  if (!accountName) return null;

  const now = Date.now();
  const cached = ACCOUNT_TO_INTEG_CACHE.get(userId);
  if (cached && (now - cached.ts) < ACCOUNT_TO_INTEG_TTL_MS) {
    const integId = cached.map?.get(accountName);
    if (integId) return getGoogleIntegrationById(userId, integId);
  }

  const integrations = await listGoogleIntegrations(userId);
  const map = new Map();

  for (const integ of integrations) {
    try {
      const { access_token } = await ensureAccessToken(integ);
      const data = await listAccounts(access_token);
      for (const a of (data?.accounts || [])) {
        if (a?.name) map.set(a.name, integ.id);
      }
    } catch (e) {
      // ignore per-connection failures; they may be revoked. status endpoint handles reauth separately.
      console.warn(
        "[pickIntegrationForAccount] integration failed",
        integ?.id,
        e?.status || "",
        e?.body || e?.message || e
      );
    }
  }

  ACCOUNT_TO_INTEG_CACHE.set(userId, { ts: now, map });

  const integId = map.get(accountName);
  if (!integId) return null;
  return getGoogleIntegrationById(userId, integId);
}

// ----------------------
// 1) START
// ----------------------
router.get('/start', authenticate, oauthRateLimit, (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID || '';
  if (!clientId) {
    auditFailure(req, "google.oauth.start", {
      target_type: "integration",
      provider: "google",
      metadata: { reason: "missing_client_id" },
    });
    return googleError(res, 500, 'config', 'Google integration is not configured');
  }

  const u = req.user;
  if (!u?.user_id) {
    auditFailure(req, "google.oauth.start", {
      target_type: "integration",
      provider: "google",
      metadata: { reason: "unauthorized" },
    });
    return googleError(res, 401, 'unauthorized', 'Authentication required');
  }

  const ru = computeRedirectUri(req);

  // Put redirect_uri inside state so callback uses the same value (prevents port/host mismatch)
  const state = signJwt({ uid: u.user_id, ru, at: Date.now() }, { expiresIn: '10m' });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: ru,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });

  auditSuccess(req, "google.oauth.start", {
    actor_user_id: u.user_id,
    actor_role: u.role,
    target_type: "integration",
    provider: "google",
  });

  res.redirect(`${AUTH_BASE}?${params.toString()}`);
});

// -------------------------
// 2) CALLBACK (no auth mw)
// -------------------------
router.get('/callback', oauthRateLimit, async (req, res) => {
  let uid = null;
  try {
    const { code, state } = req.query;
    if (!code || !state) {
      await auditFailure(req, "google.oauth.callback", {
        target_type: "integration",
        provider: "google",
        metadata: { reason: "missing_code_or_state" },
      });
      return res.status(400).send('Missing code/state');
    }

    let ru;
    try {
      const st = verifyJwt(String(state));
      uid = st?.uid;
      ru = st?.ru;
    } catch {
      await auditFailure(req, "google.oauth.callback", {
        target_type: "integration",
        provider: "google",
        metadata: { reason: "bad_state" },
      });
      return res.status(400).send('Bad state');
    }

    if (!uid) {
      await auditFailure(req, "google.oauth.callback", {
        target_type: "integration",
        provider: "google",
        metadata: { reason: "missing_uid" },
      });
      return res.status(400).send('Bad state (missing uid)');
    }
    if (!ru) {
      await auditFailure(req, "google.oauth.callback", {
        actor_user_id: uid,
        target_type: "integration",
        provider: "google",
        metadata: { reason: "missing_redirect_uri" },
      });
      return res.status(400).send('Bad state (missing redirect_uri)');
    }

    const body = new URLSearchParams({
      code: String(code),
      client_id: process.env.GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      redirect_uri: String(ru),
      grant_type: 'authorization_code',
    });

    const tokRes = await fetchWithTimeout(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    }, 15000);

    if (!tokRes.ok) {
      const msg = await tokRes.text().catch(() => '');
      console.error('[integrations.google/callback] token exchange failed:', tokRes.status, msg);
      await auditFailure(req, "google.oauth.callback", {
        actor_user_id: uid,
        target_type: "integration",
        provider: "google",
        metadata: { reason: "token_exchange", status: tokRes.status },
      });
      return res.redirect(`${postConnectRedirect()}?google=fail&reason=token_exchange`);
    }

    const tok = await tokRes.json();

    if (!tok.id_token) {
      console.error('[integrations.google/callback] missing id_token');
      await auditFailure(req, "google.oauth.callback", {
        actor_user_id: uid,
        target_type: "integration",
        provider: "google",
        metadata: { reason: "missing_id_token" },
      });
      return res.redirect(`${postConnectRedirect()}?google=fail&reason=missing_id_token`);
    }

    // Decode id_token locally (faster + fewer failure points than tokeninfo)
    const info = decodeJwtPayload(tok.id_token) || {};
    const sub = info.sub || null;
    const email = info.email || null;

    if (!sub) {
      console.error('[integrations.google/callback] could not decode id_token sub');
      await auditFailure(req, "google.oauth.callback", {
        actor_user_id: uid,
        target_type: "integration",
        provider: "google",
        metadata: { reason: "bad_id_token" },
      });
      return res.redirect(`${postConnectRedirect()}?google=fail&reason=bad_id_token`);
    }

    // Preserve refresh_token for SAME identity
    let prev = {};
    try {
      const existing = await getGoogleIntegrationBySubject(uid, sub);
      if (existing?.secrets_json) prev = decJson(existing.secrets_json || "{}") || {};
    } catch { }

    const expiresInSec = Number(tok.expires_in || 3600);
    const expiryDateSec = Math.floor(Date.now() / 1000) + expiresInSec;

    const secrets = {
      access_token: tok.access_token,
      refresh_token: tok.refresh_token || prev.refresh_token || null,

      // Store in SECONDS to match ensureAccessToken()
      expiry_date: expiryDateSec,

      scope: tok.scope,
      token_type: tok.token_type || 'Bearer',
      id_token: tok.id_token,
      email: email || prev.email || null,
      sub: sub || prev.sub || null,
    };

    await ensureGoogleIntegrationIndexes();

    let savedIntegration = null;
    try {
      savedIntegration = await upsertGoogleIntegration(uid, {
        provider: "google",
        provider_email: email || prev.email || null,
        provider_subject: sub || prev.sub || null,
        needs_reauth: false,
        revoked_at: null,
        reauth_reason: null,
        scopes: (tok.scope || "").split(" ").filter(Boolean),
        secrets_json: encJson({ ...prev, ...secrets }),
      });
    } catch (e) {
      if (e?.code === 11000 && e?.keyPattern?.user_id === 1 && e?.keyPattern?.provider === 1) {
        console.warn("[integrations.google/callback] duplicate on {user_id,provider}; fixing indexes and retrying once");
        await ensureGoogleIntegrationIndexes();
        savedIntegration = await upsertGoogleIntegration(uid, {
          provider: "google",
          provider_email: email || prev.email || null,
          provider_subject: sub || prev.sub || null,
          needs_reauth: false,
          revoked_at: null,
          reauth_reason: null,
          scopes: (tok.scope || "").split(" ").filter(Boolean),
          secrets_json: encJson({ ...prev, ...secrets }),
        });
      } else {
        throw e;
      }
    }

    await auditSuccess(req, "google.oauth.callback", {
      actor_user_id: uid,
      target_type: "integration",
      target_id: savedIntegration?.id || null,
      provider: "google",
      metadata: { email },
    });

    return res.redirect(`${postConnectRedirect()}?google=ok`);
  } catch (e) {
    console.error('[integrations.google/callback] fatal error:', e);
    await auditFailure(req, "google.oauth.callback", {
      actor_user_id: uid,
      target_type: "integration",
      provider: "google",
      metadata: { reason: e?.message || "server_error" },
    });
    return res.redirect(`${postConnectRedirect()}?google=fail&reason=server_error`);
  }
});

// ---------------------------
// 3) STATUS (session auth)
// ---------------------------
router.get("/status", authenticate, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const integ = await getActiveGoogleIntegration(userId);

    if (!integ) {
      return sendSuccess(res, { data: {
        connected: false,
        needs_reauth: false,
        email: null,
        scopes: [],
        updated_at: null,
        activeIntegrationId: null,
      }, message: "Google connection status loaded" });
    }

    let email = integ.provider_email || null;
    try {
      const secrets = decJson(integ.secrets_json || "{}");
      email = secrets.email || email;
    } catch { }

    try {
      // This will clear needs_reauth on success, or throw reauth_required on invalid_grant
      await ensureAccessToken(integ);
    } catch (e) {
      if (e?.code === "reauth_required") {
        return sendSuccess(res, { data: {
          connected: false,
          needs_reauth: true,
          email,
          scopes: integ.scopes || [],
          updated_at: integ.updated_at || null,
          activeIntegrationId: integ.id || null,
        }, message: "Google connection requires reconnection" });
      }

      console.error("[integrations.google/status] token check failed", e);
      return googleError(res, 502, "status_failed", "Unable to load Google connection status");
    }

    // Re-read after ensureAccessToken may have cleared flags
    const fresh = await getActiveGoogleIntegration(userId);

    return sendSuccess(res, { data: {
      connected: true,
      needs_reauth: false,
      email,
      scopes: fresh?.scopes || integ.scopes || [],
      updated_at: fresh?.updated_at || integ.updated_at || null,
      activeIntegrationId: fresh?.id || integ.id || null,
    }, message: "Google connection status loaded" });
  } catch (e) {
    console.error("[integrations.google/status] failed", e);
    return googleError(res, 502, "status_failed", "Unable to load Google connection status");
  }
});

router.get("/connections", authenticate, async (req, res) => {
  const list = await listGoogleIntegrations(req.user.user_id);
  const connections = list.map((x) => ({
    id: x.id,

    // return BOTH shapes to avoid breaking older UI code
    email: x.provider_email || null,
    provider_email: x.provider_email || null,

    provider_subject: x.provider_subject || null,
    // is_active: !!x.is_active || x.active === true,
    is_active: !!x.is_active,
    active: x.active !== false,

    scopes: Array.isArray(x.scopes) ? x.scopes : [],
    needs_reauth: !!x.needs_reauth,

    updated_at: x.updated_at || null,
  }));
  return sendSuccess(res, { data: { connections }, message: "Google connections loaded" });
});

router.post("/connections/:id/activate", authenticate, mutationRateLimit, async (req, res) => {
  try {
    const updated = await setActiveGoogleIntegration(req.user.user_id, req.params.id);
    if (!updated) {
      await auditFailure(req, "google.connection.activate", {
        target_type: "integration",
        target_id: req.params.id,
        provider: "google",
        metadata: { reason: "connection_not_found" },
      });
      return googleError(res, 404, "connection_not_found", "Google connection not found");
    }
    await auditSuccess(req, "google.connection.activate", {
      target_type: "integration",
      target_id: updated.id,
      provider: "google",
    });
    return sendSuccess(res, { data: { ok: true, activeIntegrationId: updated.id }, message: "Google connection activated" });
  } catch (e) {
    console.error("[integrations.google/activate] failed", e);
    await auditFailure(req, "google.connection.activate", {
      target_type: "integration",
      target_id: req.params.id,
      provider: "google",
      metadata: { reason: e?.message || "server_error" },
    });
    return googleError(res, 500, "server_error", "Unable to activate Google connection");
  }
});

router.post("/disconnect", authenticate, mutationRateLimit, async (req, res) => {
  try {
    const userId = req.user.user_id;

    const integrations = await col("integrations");

    // Disable all google integrations for safety
    await integrations.updateMany(
      { user_id: userId, provider: "google" },
      {
        $set: {
          active: false,
          is_active: false,
          needs_reauth: true,
          revoked_at: new Date(),
          updated_at: new Date(),
        },
      }
    );

    await auditSuccess(req, "google.connection.disconnect", {
      target_type: "integration",
      provider: "google",
    });

    return sendSuccess(res, { data: { ok: true }, message: "Google disconnected" });
  } catch (e) {
    console.error("[integrations.google/disconnect] failed", e);
    await auditFailure(req, "google.connection.disconnect", {
      target_type: "integration",
      provider: "google",
      metadata: { reason: e?.message || "server_error" },
    });
    return googleError(res, 500, "server_error", "Unable to disconnect Google");
  }
});

// ---------------------------
// 4) ACCOUNTS (session auth)
// ---------------------------
const ACCOUNTS_CACHE = new Map() // user_id -> { ts, data, inflight, cooldownUntil }
const ACCOUNTS_TTL_MS = 60_000
const COOLDOWN_MS = 60_000

// --- accountName -> integration mapping (multi-account) ---
const ACCOUNT_OWNER_CACHE = new Map(); // key: `${userId}:${accountName}` -> { ts, integrationId }
const ACCOUNT_OWNER_TTL_MS = 5 * 60 * 1000;

async function getIntegrationForAccountName(userId, accountName) {
  const key = `${userId}:${accountName}`;
  const cached = ACCOUNT_OWNER_CACHE.get(key);
  const now = Date.now();

  if (cached && (now - cached.ts) < ACCOUNT_OWNER_TTL_MS) {
    const integ = await getGoogleIntegrationById(userId, cached.integrationId);
    if (integ && integ.active !== false) return integ;
    ACCOUNT_OWNER_CACHE.delete(key);
  }

  const integrations = await listGoogleIntegrations(userId);

  for (const integ of integrations) {
    try {
      const { access_token } = await ensureAccessToken(integ);
      const data = await listAccounts(access_token);
      const ok = (data?.accounts || []).some(a => a?.name === accountName);
      if (ok) {
        ACCOUNT_OWNER_CACHE.set(key, { ts: now, integrationId: integ.id });
        return integ;
      }
    } catch (e) {
      // Ignore and try next integration
    }
  }

  return null;
}

async function getAccessTokenForAccount(userId, accountName, integrationId = null) {
  // If UI passes integrationId, use it directly
  if (integrationId) {
    const integ = await getGoogleIntegrationById(userId, integrationId);
    if (integ && integ.active !== false) {
      const { access_token } = await ensureAccessToken(integ);
      return { access_token, integ };
    }
  }

  // Fallback: find integration that owns this accountName
  const integ =
    (accountName ? await getIntegrationForAccountName(userId, accountName) : null) ||
    await getActiveGoogleIntegration(userId);

  if (!integ) {
    const e = new Error("no_integration");
    e.code = "no_integration";
    throw e;
  }

  const { access_token } = await ensureAccessToken(integ);
  return { access_token, integ };
}

async function listAllAccountsForUser(userId) {
  const integrations = await listGoogleIntegrations(userId);

  const raw = [];
  const errors = [];

  for (const integ of integrations) {
    // skip disconnected/revoked integrations
    if (integ?.active === false) continue;

    try {
      const { access_token } = await ensureAccessToken(integ);
      const data = await listAccounts(access_token);

      for (const a of (data?.accounts || [])) {
        const norm = normalizeAccount(a);
        if (!norm?.name) continue;

        raw.push({
          ...norm,
          integration_id: integ.id,
          owner_email: integ.provider_email || null,
          owner_subject: integ.provider_subject || null,
        });
      }
    } catch (e) {
      errors.push({
        integration_id: integ?.id || null,
        provider_email: integ?.provider_email || null,
        code: "integration_failed",
        status: e?.status || null,
        message: "Google account access failed",
      });
    }
  }

  // Dedupe by accountName, but keep owners list
  const byName = new Map();
  for (const row of raw) {
    const key = row.name;
    const existing = byName.get(key);
    const owner = { integration_id: row.integration_id, email: row.owner_email };

    if (!existing) {
      byName.set(key, {
        ...row,
        owners: [owner],
      });
    } else {
      existing.owners.push(owner);
    }
  }

  return { accounts: Array.from(byName.values()), errors };
}

router.get('/accounts', authenticate, syncRateLimit, async (req, res) => {
  const uid = req.user.user_id
  if (req.query.scope === "selected") {
    try {
      const { canonical } = await selectionContext(uid);
      if (canonical.status !== "connected") {
        return googleError(res, 409, canonical.status === "migration_required"
          ? "google_identity_migration_required" : "google_selection_revalidation_required",
        "A canonical Google identity is required");
      }
      const { access_token } = await ensureAccessToken(canonical.integration);
      const result = await listAccounts(access_token);
      const accounts = (result.accounts || []).map(normalizeAccount).filter(({ name }) => name)
        .map((account) => ({ ...account, integration_id: canonical.integration.id }));
      return sendSuccess(res, { data: { accounts }, message: "Google accounts loaded" });
    } catch (error) {
      if (sendAccessFailure(res, error)) return;
      if (error?.code === "reauth_required") {
        return googleError(res, 409, "reauth_required", "Reconnect Google to load accounts", "access_revoked");
      }
      return googleError(res, 502, "accounts_list_failed", "Unable to load Google accounts");
    }
  }
  const entry = ACCOUNTS_CACHE.get(uid) || {}
  const now = Date.now()

  if (entry.cooldownUntil && now < entry.cooldownUntil) {
    if (entry.data) return sendSuccess(res, { data: { accounts: entry.data.accounts || [], errors: entry.data.errors || [] }, message: 'Google accounts loaded' })
    return googleError(res, 502, 'accounts_list_failed', 'Unable to load Google accounts')
  }

  const fresh = entry.ts && (now - entry.ts < ACCOUNTS_TTL_MS)
  if (fresh && entry.data) return sendSuccess(res, { data: { accounts: entry.data.accounts || [], errors: entry.data.errors || [] }, message: 'Google accounts loaded' })

  if (entry.inflight) {
    try {
      const data = await entry.inflight
      return sendSuccess(res, { data: { accounts: data.accounts || [], errors: data.errors || [] }, message: 'Google accounts loaded' })
    } catch (err) {
      console.error("[integrations.google/accounts] inflight failed", err?.status || "", err?.body || err?.message || err)
      return googleError(res, 502, "accounts_list_failed", "Unable to load Google accounts")
    }
  }

  const p = (async () => {
    try {
      const data = await listAllAccountsForUser(uid)
      ACCOUNTS_CACHE.set(uid, { ts: Date.now(), data, inflight: null })
      return data
    } catch (err) {
      if (err?.status === 429) {
        ACCOUNTS_CACHE.set(uid, { ...entry, inflight: null, cooldownUntil: Date.now() + COOLDOWN_MS })
      } else {
        ACCOUNTS_CACHE.set(uid, { ...entry, inflight: null })
      }
      throw err
    }
  })()

  ACCOUNTS_CACHE.set(uid, { ts: 0, data: null, inflight: p })

  try {
    const data = await p
    return sendSuccess(res, { data: { accounts: data.accounts || [], errors: data.errors || [] }, message: 'Google accounts loaded' })
  } catch (err) {
    console.error('[integrations.google/accounts] failed', err?.status || '', err?.body || err?.message || err)
    return googleError(res, 502, "accounts_list_failed", "Unable to load Google accounts")
  }
})


// ---------------------------
// 5) LOCATIONS (session auth)
// ---------------------------
router.get('/locations', authenticate, syncRateLimit, async (req, res) => {
  try {
    const locationFirst = locationFirstSelectionEnabled() || req.query.scope === "selected";
    let accountName;
    try {
      accountName = normalizeAccountResourceName(req.query.accountName);
    } catch (e) {
      return googleError(res, e.http_status || 400, e.code || "bad_request", e.message || "Invalid account name");
    }

    if (!accountName && !locationFirst) {
      return googleError(res, 400, 'bad_request', 'accountName required');
    }

    const integrationId = String(req.query.integrationId || "") || null;
    const selectedScope = locationFirst
      ? await resolveSelectedLocationScope(req.user.user_id, accountName, integrationId)
      : await getAccessTokenForAccount(req.user.user_id, accountName, integrationId);
    accountName = selectedScope.accountName || accountName;
    const { access_token } = selectedScope;
    const data = await listLocations(access_token, accountName);

    return sendSuccess(res, { data: { locations: (data.locations || []).map(normalizeLocation) }, message: 'Google locations loaded' });
  } catch (err) {
    console.error('[integrations.google/locations] failed', err?.status || '', err?.body || err?.message || err);

    if (err?.code === "reauth_required") {
      return googleError(res, 409, "reauth_required", "Google connection expired/revoked. Please reconnect Google.", "access_revoked");
    }

    const status = Number(err?.status || 502);
    return googleError(res, status, err?.code || 'locations_list_failed', status < 500 ? err.message : 'Unable to load Google locations');
  }
});


// ---------------------------
// 6) LOCATIONS IMPORT (session auth)
// ---------------------------
router.post('/locations/import', authenticate, syncRateLimit, async (req, res) => {
  try {
    const locationFirst = locationFirstSelectionEnabled();
    let accountName;
    try {
      accountName = normalizeAccountResourceName(req.body?.accountName);
    } catch (e) {
      return googleError(res, e.http_status || 400, e.code || "bad_request", e.message || "Invalid account name");
    }

    if (!accountName && !locationFirst) {
      return googleError(res, 400, 'bad_request', 'accountName required');
    }

    // const integ = await getActiveGoogleIntegration(req.user.user_id)
    const integrationId = String(req.body?.integrationId || "") || null;
    const selectedScope = locationFirst
      ? await resolveSelectedLocationScope(req.user.user_id, accountName, integrationId)
      : await getAccessTokenForAccount(req.user.user_id, accountName, integrationId);
    accountName = selectedScope.accountName || accountName;
    const { access_token, integ } = selectedScope;
    if (!integ) {
      await auditFailure(req, "google.locations.import", {
        target_type: "location",
        provider: "google",
        metadata: { accountName, reason: "no_integration" },
      });
      return googleError(res, 404, 'no_integration', 'Google connection not found')
    }

    // const { access_token } = await ensureAccessToken(integ)
    const data = await listLocations(access_token, accountName)

    const list = selectProviderLocationsForImport(data.locations, req.body, locationFirst)
    const locations = await col('locations')
    let inserted = 0
    let updated = 0
    let conflicted = 0

    for (const loc of list) {
      const norm = normalizeLocation(loc)

      const doc = {
        user_id: req.user.user_id,
        provider: 'google',
        provider_account_name: accountName,     // accounts/xxx
        provider_location_name: norm.name,      // locations/yyy
        status: 'active',

        title: norm.title,
        storeCode: norm.storeCode,
        websiteUri: norm.websiteUri,
        primaryPhone: norm.primaryPhone,
        address: norm.address,
        mapsUri: norm.mapsUri,
        placeId: norm.placeId,

        updated_at: new Date(),
        integration_id: integ.id,
      }

      const identity = { user_id: req.user.user_id, provider: 'google', provider_location_name: doc.provider_location_name };
      if (locationFirst) {
        const outcome = await upsertSelectedLocationAtomic({
          collection: locations,
          identity,
          document: doc,
          newId: crypto.randomUUID(),
        });
        if (outcome === "inserted") inserted++;
        else if (outcome === "updated") updated++;
        else conflicted++;
      } else {
        await locations.updateOne(
          identity,
          { $set: doc, $setOnInsert: { id: crypto.randomUUID(), created_at: new Date() } },
          { upsert: true }
        )
        inserted++
      }
    }

    await auditSuccess(req, "google.locations.import", {
      target_type: "location",
      provider: "google",
      metadata: locationFirst
        ? { accountName, integration_id: integ.id, inserted, updated, conflicted }
        : { accountName, integration_id: integ.id, upserted: inserted },
    });

    const responseData = locationFirst ? { inserted, updated, conflicted } : { inserted };
    return sendSuccess(res, { data: responseData, message: 'Google locations imported' })
  } catch (err) {
    console.error('[integrations.google/locations.import] failed', err?.status || '', err?.body || err?.message || err)
    await auditFailure(req, "google.locations.import", {
      target_type: "location",
      provider: "google",
      metadata: { reason: err?.message || "locations_import_failed", status: err?.status || null },
    });
    const status = Number(err?.http_status || err?.status || 502);
    return googleError(res, status, err?.code || 'locations_import_failed', status < 500 ? err.message : 'Unable to import Google locations')
  }
})

router.post("/locations/reconcile", authenticate, syncRateLimit, async (req, res) => {
  try {
    const userId = req.user.user_id;

    const integrations = await listGoogleIntegrations(userId);
    if (!integrations.length) {
      await auditFailure(req, "google.locations.reconcile", {
        target_type: "location",
        provider: "google",
        metadata: { reason: "no_integration" },
      });
      return googleError(res, 409, "no_integration", "Google not connected");
    }

    // Build accountName -> integrationId mapping
    const accountToIntegration = new Map();
    const errors = [];

    for (const integ of integrations) {
      try {
        const { access_token } = await ensureAccessToken(integ);
        const data = await listAccounts(access_token);
        for (const a of data?.accounts || []) {
          if (a?.name) accountToIntegration.set(a.name, integ.id);
        }
      } catch (e) {
        errors.push({
          integration_id: integ.id,
          code: "integration_failed",
          message: "Google account access failed",
          status: e?.status || null,
        });
      }
    }

    const locations = await col("locations");
    const rows = await locations
      .find({ user_id: userId, provider: "google" }, { projection: { _id: 0, id: 1, provider_account_name: 1, integration_id: 1 } })
      .toArray();

    let updated = 0;
    let unmatched = 0;

    for (const loc of rows) {
      const want = accountToIntegration.get(loc.provider_account_name);
      if (!want) {
        unmatched++;
        continue;
      }
      if (loc.integration_id !== want) {
        await locations.updateOne(
          { id: loc.id, user_id: userId, provider: "google" },
          { $set: { integration_id: want, updated_at: new Date() } }
        );
        updated++;
      }
    }

    await auditSuccess(req, "google.locations.reconcile", {
      target_type: "location",
      provider: "google",
      metadata: {
        scanned: rows.length,
        updated,
        unmatched,
        integrations_checked: integrations.length,
        error_count: errors.length,
      },
    });

    return sendSuccess(res, { data: {
      scanned: rows.length,
      updated,
      unmatched,
      integrations_checked: integrations.length,
      errors,
    }, message: "Google locations reconciled" });
  } catch (err) {
    console.error("[integrations.google/locations.reconcile] failed", err);
    await auditFailure(req, "google.locations.reconcile", {
      target_type: "location",
      provider: "google",
      metadata: { reason: err?.message || "server_error" },
    });
    return googleError(res, 500, "server_error", "Unable to reconcile Google locations");
  }
});

// ---------------------------
// 7) LOCATION MEDIA (logo/profile photo)
// ---------------------------
router.get('/location-media', authenticate, syncRateLimit, async (req, res) => {
  try {
    const accountName = String(req.query.accountName || '')
    const locationName = String(req.query.locationName || '')
    if (!accountName || !locationName) {
      return googleError(res, 400, 'bad_request', 'accountName and locationName required')
    }

    const integ =
      (await pickIntegrationForAccount(req.user.user_id, accountName)) ||
      (await getActiveGoogleIntegration(req.user.user_id));
    if (!integ) return googleError(res, 404, 'no_integration', 'Google connection not found')

    const { access_token } = await ensureAccessToken(integ)
    const data = await listLocationMedia(accountName, locationName, access_token, { pageSize: 10 })

    // pick best URLs for UI
    const items = data.mediaItems || []
    const pick = (cat) => items.find(x => (x?.mediaFormat?.category || x?.category) === cat) || null

    const profile = pick('PROFILE') || pick('LOGO') || null
    const cover = pick('COVER') || null

    return sendSuccess(res, { data: {
      profilePhotoUrl: profile?.googleUrl || profile?.mediaFormat?.googleUrl || null,
      coverPhotoUrl: cover?.googleUrl || cover?.mediaFormat?.googleUrl || null,
      count: items.length
    }, message: 'Google location media loaded' })
  } catch (err) {
    console.error('[integrations.google/location-media] failed', err?.status || '', err?.body || err?.message || err)
    return googleError(res, 502, 'location_media_failed', 'Unable to load Google location media')
  }
})

// ---------------------------
// 8) PERFORMANCE (Dashboard)
// ---------------------------

// GBP Performance API valid DailyMetric values (see docs)
// https://developers.google.com/my-business/reference/performance/rest/v1/locations/fetchMultiDailyMetricsTimeSeries#dailymetric
const ALLOWED_DAILY_METRICS = new Set([
  'WEBSITE_CLICKS',
  'CALL_CLICKS',
  'BUSINESS_DIRECTION_REQUESTS',
  'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
  'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
  'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
  'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
  'BUSINESS_CONVERSATIONS',
  'BUSINESS_BOOKINGS',
  'BUSINESS_FOOD_ORDERS',
  'BUSINESS_FOOD_MENU_CLICKS',
])

// Back-compat: map your old “aggregate” names to the actual API enums
const METRIC_ALIASES = {
  // legacy -> valid
  DIRECTIONS_REQUESTS: ['BUSINESS_DIRECTION_REQUESTS'],
  BUSINESS_IMPRESSIONS_SEARCH: [
    'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
    'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
  ],
  BUSINESS_IMPRESSIONS_MAPS: [
    'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
    'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
  ],
}

function normalizeMetricName(m) {
  return String(m || '').trim().toUpperCase()
}

function expandAndValidateMetrics(requestedMetrics) {
  const requested = (requestedMetrics || [])
    .map(normalizeMetricName)
    .filter(Boolean)

  const groups = [] // [{ key, expanded: [] }]
  const expandedSet = new Set()

  for (const key of requested) {
    const expanded = METRIC_ALIASES[key] || [key]

    for (const m of expanded) {
      if (!ALLOWED_DAILY_METRICS.has(m)) {
        const e = new Error(`invalid_metric:${m}`)
        e.code = 'invalid_metric'
        e.metric = m
        e.allowed = Array.from(ALLOWED_DAILY_METRICS).sort()
        throw e
      }
      expandedSet.add(m)
    }

    groups.push({ key, expanded })
  }

  return { requested, expanded: Array.from(expandedSet), groups }
}

function buildTotalsByMetric(raw) {
  // raw.multiDailyMetricTimeSeries[*].dailyMetricTimeSeries[*]
  const totals = new Map()

  for (const series of (raw?.multiDailyMetricTimeSeries || [])) {
    for (const s of (series?.dailyMetricTimeSeries || [])) {
      const metric = s?.dailyMetric
      if (!metric) continue
      const values = s?.timeSeries?.datedValues || []
      let sum = 0
      for (const v of values) sum += Number(v?.value || 0)
      totals.set(metric, (totals.get(metric) || 0) + sum)
    }
  }

  return totals
}

router.get('/performance', authenticate, async (req, res) => {
  try {
    const locationId = String(req.query.locationId || '')
    const days = Math.max(1, Math.min(90, Number(req.query.days || 30)))

    if (!locationId) {
      return googleError(res, 400, 'bad_request', 'locationId required')
    }

    const { location: loc } = await requireOwnedOrganizationLocationAccess({
      userId: req.user.user_id,
      locationId,
      provider: 'google',
      allowedRoles: LOCATION_READ_ROLES,
    });

    let integ = null;

    // Prefer the integration that imported/owns this location
    if (loc?.integration_id) {
      integ = await getGoogleIntegrationById(req.user.user_id, loc.integration_id);
    }

    // Fallback: active integration (older locations may not have integration_id)
    if (!integ) {
      integ = await getActiveGoogleIntegration(req.user.user_id);
    }

    if (!integ) {
      return googleError(res, 404, "no_integration", "Google connection not found");
    }

    const { access_token } = await ensureAccessToken(integ);

    // If caller passes metrics=... use it. Otherwise keep your legacy list (we’ll alias-expand it).
    const requestedMetrics = req.query.metrics
      ? String(req.query.metrics).split(',').map(s => s.trim()).filter(Boolean)
      : [
        'WEBSITE_CLICKS',
        'CALL_CLICKS',
        'DIRECTIONS_REQUESTS',
        'BUSINESS_IMPRESSIONS_SEARCH',
        'BUSINESS_IMPRESSIONS_MAPS',
      ]

    const { requested, expanded, groups } = expandAndValidateMetrics(requestedMetrics)

    // Call API using ONLY valid enums
    const raw = await fetchPerformance(access_token, loc.provider_location_name, { days, metrics: expanded })

    const totalsByMetric = buildTotalsByMetric(raw)

    // Return totals in the *requested* keys (including legacy names), aggregating where needed
    const out = groups.map(g => {
      let total = 0
      for (const m of g.expanded) total += Number(totalsByMetric.get(m) || 0)
      return { metric: g.key, total }
    })

    return sendSuccess(res, { data: {
      range: { days },
      metrics: out,
      // optional debug field (remove if you don’t want)
      expanded_metrics_used: expanded,
    }, message: 'Google performance loaded' })
  } catch (err) {
    if (sendAccessFailure(res, err)) return;

    if (err?.code === 'invalid_metric') {
      return sendError(res, { statusCode: 400, message: `Invalid metric: ${err.metric}`, errors: [{
          code: 'bad_request',
          message: `Invalid metric: ${err.metric}`,
        }] })
    }

    const status = err?.status || 502
    const body = err?.body || null

    console.error(
      '[integrations.google/performance] failed',
      'status=', status,
      'body=', body || err?.message || err
    )

    return googleError(res, 502, 'performance_failed', 'Unable to load Google performance')
  }
})

export default router
