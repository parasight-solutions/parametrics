// apps/api/src/routes/integrations.google.js
import { Router } from 'express'
import crypto from 'crypto'
import { signJwt, verifyJwt } from '../lib/jwt.js'
import { col, withMongoTransaction } from '../lib/mongo.js'
import { encJson, decJson } from '../lib/crypto.js'
import {
  listGoogleIntegrations,
  assertCurrentGoogleIntegration,
  getGoogleIntegrationBySubject,
  upsertGoogleIntegration,
  ensureAccessToken,
  getGoogleIntegrationById
} from '../integrations/google.store.js'
import {
  listAccounts,
  listLocations
} from '../integrations/google.js'
import { authenticate } from '../middleware/auth.js'
import { mutationRateLimit, oauthRateLimit, syncRateLimit } from '../middleware/rateLimit.js'
import { ensureGoogleIntegrationIndexes } from "../integrations/google.indexes.js";
import { auditFailure, auditSuccess } from "../services/auditLog.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import { disconnectGoogle, connectionEpoch, disconnectedError, isStandaloneTransactionError } from "../services/googleConnection.js";
import {
  getGoogleSelection,
  resolveCanonicalGoogleIntegration,
  saveGoogleSelection,
  toSelectionState,
} from "../services/googleSelection.js";
import {
  googleConfigurationError,
  resolveConfigurationLocations,
  saveGoogleConfiguration,
  validateLocationNames,
} from "../services/googleConfiguration.js";

const router = Router()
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
  "google_disconnected",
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
  return process.env.GOOGLE_POST_CONNECT_REDIRECT || 'http://localhost:5000/integrations/google/connected';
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

export async function resolvePreviewAccount(userId, accountName, integrationId, {
  getContext = selectionContext,
  ensureToken = ensureAccessToken,
  fetchAccounts = listAccounts,
} = {}) {
  const { canonical } = await getContext(userId);
  if (canonical.status === "migration_required") {
    throw googleConfigurationError(409, "google_identity_migration_required", "Multiple Google identities require explicit migration.");
  }
  const integration = canonical.integration;
  if (canonical.status !== "connected" || integration?.user_id !== userId ||
      integration.provider !== "google" || integration.active === false || integration.needs_reauth) {
    throw googleConfigurationError(409, "reauth_required", "Reconnect Google to manage locations.");
  }
  if (integrationId && integrationId !== integration.id) {
    throw googleConfigurationError(409, "google_identity_selection_mismatch", "Use the canonical Google connection to manage locations.");
  }
  const { access_token } = await ensureToken(integration);
  const accounts = await fetchAccounts(access_token, fetchAccounts === listAccounts
    ? { beforeRequest: () => assertCurrentGoogleIntegration(integration) } : undefined);
  if (!(accounts.accounts || []).some(({ name }) => name === accountName)) {
    throw googleConfigurationError(403, "google_account_not_accessible", "This Google account is no longer accessible through your connection.");
  }
  return { integration, access_token };
}

export async function previewGoogleLocations(userId, accountName, {
  resolveAccount = resolvePreviewAccount,
  fetchLocations = listLocations,
  collection = col,
} = {}) {
  const { integration, access_token } = await resolveAccount(userId, accountName);
  const { locations } = await fetchLocations(access_token, accountName, fetchLocations === listLocations
    ? { beforeRequest: () => assertCurrentGoogleIntegration(integration) } : undefined);
  const available = (locations || []).map(normalizeLocation).filter(({ name }) => /^locations\/\d+$/.test(name));
  const imported = await (await collection("locations")).find({
    user_id: userId,
    provider: "google",
    integration_id: integration.id,
    provider_account_name: accountName,
    provider_location_name: { $in: available.map(({ name }) => name) },
  }, { projection: { provider_location_name: 1 } }).toArray();
  const importedNames = new Set(imported.map(({ provider_location_name }) => provider_location_name));
  return available.map((location) => ({ ...location, imported: importedNames.has(location.name) }));
}

function configurationFailure(res, error, operation) {
  if (error?.code === "reauth_required" || (error?.code === "google_http_error" && error.status === 401)) {
    return googleError(res, 409, "reauth_required", "Reconnect Google to manage locations.", "access_revoked");
  }
  if (error?.code === "google_http_error" && [403, 404, 429].includes(error.status)) {
    return googleError(res, error.status, "google_request_failed", error.status === 429
      ? "Google is receiving too many requests. Try again shortly."
      : "Google no longer grants access to the requested account or locations.");
  }
  if (error?.status >= 400 && error.status < 500) {
    return googleError(res, error.status, error.code || "bad_request", error.message);
  }
  if (error?.code === 20 || error?.codeName === "IllegalOperation") {
    return googleError(res, 503, "google_configuration_transactions_required", "Saving Google configuration requires a transaction-capable database.");
  }
  console.error(`[integrations.google/${operation}] failed`, error?.code || error?.name);
  return googleError(res, 502, "google_configuration_request_failed", operation === "configure"
    ? "Unable to confirm the Google configuration was saved. Try saving again."
    : "Unable to load Google locations.");
}

router.get("/locations/preview", authenticate, syncRateLimit, async (req, res) => {
  try {
    const accountName = normalizeSelectedAccountResourceName(req.query.accountName);
    const locations = await previewGoogleLocations(req.user.user_id, accountName);
    return sendSuccess(res, { data: { locations }, message: "Google locations loaded" });
  } catch (error) {
    return configurationFailure(res, error, "locations/preview");
  }
});

router.post("/configure", authenticate, mutationRateLimit, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const { integrationId, providerAccountName, expectedVersion, locationNames } = req.body || {};
    const accountName = normalizeSelectedAccountResourceName(providerAccountName);
    if (typeof integrationId !== "string" || !integrationId.trim()) {
      return googleError(res, 400, "bad_request", "integrationId is required.");
    }
    if (expectedVersion != null && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      return googleError(res, 409, "selection_version_conflict", "Google account selection version conflict.");
    }
    const names = validateLocationNames(locationNames);
    const { integration, access_token } = await resolvePreviewAccount(userId, accountName, integrationId);
    const { locations } = await listLocations(access_token, accountName,
      { beforeRequest: () => assertCurrentGoogleIntegration(integration) });
    const selected = resolveConfigurationLocations(locations || [], names).map(normalizeLocation);
    const data = await saveGoogleConfiguration({
      userId, accountName, integration, expectedVersion, locations: selected,
    });
    return sendSuccess(res, { data, message: "Google configuration saved." });
  } catch (error) {
    return configurationFailure(res, error, "configure");
  }
});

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
  if (!/^accounts\/\d+$/.test(selection.provider_account_name) ||
      !Number.isSafeInteger(selection.version) || selection.version < 1 ||
      !selection.validated_at || !Number.isFinite(new Date(selection.validated_at).getTime())) {
    throw Object.assign(new Error("Selected Google account requires revalidation"), { status: 409, code: "google_selection_revalidation_required" });
  }
  const integration = await getIntegration(userId, selection.integration_id);
  if (!integration || integration.id !== selection.integration_id || integration.user_id !== userId ||
      integration.active === false || integration.needs_reauth === true ||
      !integration.provider_subject || integration.provider_subject !== selection.provider_subject) {
    throw Object.assign(new Error("Selected Google identity requires revalidation"), { status: 409, code: "google_selection_revalidation_required" });
  }
  const { access_token } = await ensureToken(integration);
  const accounts = await fetchAccounts(access_token, fetchAccounts === listAccounts
    ? { beforeRequest: () => assertCurrentGoogleIntegration(integration) } : undefined);
  if (!(accounts?.accounts || []).some((account) => account?.name === selection.provider_account_name)) {
    throw Object.assign(new Error("Selected Google account is no longer accessible"), { status: 409, code: "google_selection_revalidation_required" });
  }
  return { accountName: selection.provider_account_name, integrationId: integration.id, access_token, integ: integration };
}

export function selectProviderLocationsForImport(providerLocations, body) {
  const rows = Array.isArray(providerLocations) ? providerLocations : [];
  if (body?.importAll === true) return rows;
  const names = Array.isArray(body?.locationNames)
    ? new Set(body.locationNames.map((value) => String(value || "").trim()).filter(Boolean))
    : new Set();
  if (!names.size) {
    throw Object.assign(new Error("locationNames or importAll=true is required"), { status: 400, code: "google_location_import_scope_required" });
  }
  return rows.filter((location) => names.has(location?.name));
}

export async function upsertSelectedLocationAtomic({ collection, identity, document, newId, now = new Date(), session }) {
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
      { upsert: true, ...(session && { session }) },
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
    const { selection, canonical, integrations } = await selectionContext(userId);
    const selectedIntegration = integrations.find((item) =>
      item.id === selection?.integration_id && item.provider_subject === selection?.provider_subject);
    const state = {
      ...toSelectionState(selection, canonical),
      identityEmail: canonical.integration?.provider_email || selectedIntegration?.provider_email || null,
      canDisconnect: Boolean(selection && selectedIntegration && !selection.disconnected_at &&
        Number.isFinite(new Date(selection.validated_at || NaN).getTime())),
    };
    if (selection && state.selectionStatus === "valid") {
      try {
        const { access_token } = await ensureAccessToken(canonical.integration);
        const accounts = await listAccounts(access_token,
          { beforeRequest: () => assertCurrentGoogleIntegration(canonical.integration) });
        if (!(accounts?.accounts || []).some((account) => account?.name === selection.provider_account_name)) {
          state.selectionStatus = "revalidation_required";
        }
      } catch {
        state.connected = false;
        state.selectionStatus = "revalidation_required";
      }
    }
    if (state.selectionStatus === "valid" && connectionEpoch(canonical.integration)) {
      const locations = await col("locations");
      const rows = await locations.find({
        user_id: userId, provider: "google", integration_id: selection.integration_id,
        provider_account_name: selection.provider_account_name, google_suspension: null,
        google_connection_epoch: connectionEpoch(canonical.integration), google_recovery: { $exists: true },
      }, { projection: { _id: 0, google_recovery: 1 } }).toArray();
      if (rows.length) state.recovery = rows.reduce((summary, { google_recovery: row }) => ({
        pending: summary.pending || row.pending,
        resumed: summary.resumed + row.resumed,
        missed: summary.missed + row.missed,
      }), { pending: false, resumed: 0, missed: 0 });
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
    const { canonical, selection: currentSelection } = await selectionContext(userId);
    if (currentSelection?.disconnected_at || connectionEpoch(canonical.integration)) {
      return googleError(res, 409, "google_configuration_required", "Save verified locations through Google configuration.");
    }
    if (canonical.status === "migration_required") {
      return googleError(res, 409, "google_identity_migration_required", "Multiple Google identities require explicit migration");
    }
    if (canonical.status !== "connected" || canonical.integration?.id !== integrationId) {
      return googleError(res, 409, "google_identity_selection_mismatch", "Select an account through the canonical Google identity");
    }
    const integration = await getGoogleIntegrationById(userId, integrationId);
    if (!integration || integration.active === false || integration.needs_reauth === true) {
      return googleError(res, 403, "invalid_google_integration", "Google integration is not available to this user");
    }
    const { access_token } = await ensureAccessToken(integration);
    const accounts = await listAccounts(access_token, { beforeRequest: () => assertCurrentGoogleIntegration(integration) });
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

// ----------------------
// 1) START
// ----------------------
router.get('/start', authenticate, oauthRateLimit, async (req, res) => {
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
  const selection = await getGoogleSelection(u.user_id);
  const state = signJwt({ uid: u.user_id, ru, gv: selection?.version ?? null, purpose: "gbp_connect" }, { expiresIn: '10m' });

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
    let selectionVersion;
    try {
      const st = verifyJwt(String(state));
      if (st?.purpose !== "gbp_connect" || !(st.gv === null || Number.isSafeInteger(st.gv))) throw new Error("bad_state");
      uid = st?.uid;
      ru = st?.ru;
      selectionVersion = st.gv;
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
    const selection = await getGoogleSelection(uid);
    if ((selection?.version ?? null) !== selectionVersion) {
      return res.redirect(`${postConnectRedirect()}?google=fail&reason=selection_changed`);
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
      console.error('[integrations.google/callback] token exchange failed:', tokRes.status);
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

    const verified = await fetchWithTimeout(`${TOKENINFO_URL}?${new URLSearchParams({ id_token: tok.id_token })}`);
    const info = verified.ok ? await verified.json() : {};
    if (info.aud !== process.env.GOOGLE_CLIENT_ID ||
        !["accounts.google.com", "https://accounts.google.com"].includes(info.iss) ||
        !(Number(info.exp) > Date.now() / 1000)) throw new Error("unverified_google_identity");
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
      }, { selectionVersion });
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
        }, { selectionVersion });
      } else {
        throw e;
      }
    }

    await auditSuccess(req, "google.oauth.callback", {
      actor_user_id: uid,
      target_type: "integration",
      target_id: savedIntegration?.id || null,
      provider: "google",
      metadata: { selectionVersion },
    });

    return res.redirect(`${postConnectRedirect()}?google=ok`);
  } catch (e) {
    console.error('[integrations.google/callback] failed:', e?.code || e?.name);
    await auditFailure(req, "google.oauth.callback", {
      actor_user_id: uid,
      target_type: "integration",
      provider: "google",
      metadata: { reason: e?.code || "server_error" },
    });
    return res.redirect(`${postConnectRedirect()}?google=fail&reason=server_error`);
  }
});

// ---------------------------
// 3) STATUS (session auth)
// ---------------------------
router.post("/disconnect", authenticate, mutationRateLimit, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const { integrationId, expectedVersion } = req.body || {};
    const data = await disconnectGoogle({ userId, integrationId, expectedVersion });

    await auditSuccess(req, "google.connection.disconnect", {
      target_type: "integration",
      target_id: integrationId,
      provider: "google",
      metadata: { locations_suspended: data.locationsSuspended, posts_paused: data.postsPaused },
    });

    return sendSuccess(res, { data, message: "Google Business Profile disconnected" });
  } catch (e) {
    console.error("[integrations.google/disconnect] failed", e?.code || e?.name);
    await auditFailure(req, "google.connection.disconnect", {
      target_type: "integration",
      provider: "google",
      metadata: { reason: e?.code || "server_error" },
    });
    if (e?.status >= 400 && e.status < 500) return googleError(res, e.status, e.code, e.message);
    if (e?.code === 20 || e?.codeName === "IllegalOperation") {
      return googleError(res, 503, "google_disconnect_transactions_required", "Disconnect requires a transaction-capable database.");
    }
    return googleError(res, 500, "server_error", "Unable to disconnect Google");
  }
});

// ---------------------------
// 4) ACCOUNTS (session auth)
// ---------------------------
router.get('/accounts', authenticate, syncRateLimit, async (req, res) => {
  const uid = req.user.user_id
  {
    try {
      const { canonical } = await selectionContext(uid);
      if (canonical.status !== "connected") {
        return googleError(res, 409, canonical.status === "migration_required"
          ? "google_identity_migration_required" : "google_selection_revalidation_required",
        "A canonical Google identity is required");
      }
      const { access_token } = await ensureAccessToken(canonical.integration);
      const result = await listAccounts(access_token,
        { beforeRequest: () => assertCurrentGoogleIntegration(canonical.integration) });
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
})


// ---------------------------
// 5) LOCATIONS (session auth)
// ---------------------------
router.get('/locations', authenticate, syncRateLimit, async (req, res) => {
  try {
    let accountName;
    try {
      accountName = normalizeAccountResourceName(req.query.accountName);
    } catch (e) {
      return googleError(res, e.http_status || 400, e.code || "bad_request", e.message || "Invalid account name");
    }


    const integrationId = String(req.query.integrationId || "") || null;
    const selectedScope = await resolveSelectedLocationScope(req.user.user_id, accountName, integrationId);
    accountName = selectedScope.accountName || accountName;
    const { access_token } = selectedScope;
    const data = await listLocations(access_token, accountName,
      { beforeRequest: () => assertCurrentGoogleIntegration(selectedScope.integ) });

    return sendSuccess(res, { data: { locations: (data.locations || []).map(normalizeLocation) }, message: 'Google locations loaded' });
  } catch (err) {
    console.error('[integrations.google/locations] failed', err?.status || '', err?.code || err?.name);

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
    let accountName;
    try {
      accountName = normalizeAccountResourceName(req.body?.accountName);
    } catch (e) {
      return googleError(res, e.http_status || 400, e.code || "bad_request", e.message || "Invalid account name");
    }


    const integrationId = String(req.body?.integrationId || "") || null;
    const selectedScope = await resolveSelectedLocationScope(req.user.user_id, accountName, integrationId);
    accountName = selectedScope.accountName || accountName;
    const { access_token, integ } = selectedScope;
    if (connectionEpoch(integ)) {
      return googleError(res, 409, "google_configuration_required", "Save verified locations through Google configuration.");
    }
    if (!integ) {
      await auditFailure(req, "google.locations.import", {
        target_type: "location",
        provider: "google",
        metadata: { accountName, reason: "no_integration" },
      });
      return googleError(res, 404, 'no_integration', 'Google connection not found')
    }

    const data = await listLocations(access_token, accountName,
      { beforeRequest: () => assertCurrentGoogleIntegration(integ) });

    const list = selectProviderLocationsForImport(data.locations, req.body)
    const locations = await col('locations')
    const preferences = await col("google_user_preferences");
    const filter = { user_id: req.user.user_id, integration_id: integ.id, provider_subject: integ.provider_subject,
      provider_account_name: accountName, disconnected_at: null, validated_at: { $ne: null } };
    const importLocations = async (session) => {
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
        {
          const outcome = await upsertSelectedLocationAtomic({
            collection: locations,
            identity,
            document: doc,
            newId: crypto.randomUUID(),
            session,
          });
          if (outcome === "inserted") inserted++;
          else if (outcome === "updated") updated++;
          else conflicted++;
        }
      }
      return { inserted, updated, conflicted };
    };
    let responseData;
    try {
      responseData = await withMongoTransaction(async (session) => {
        const locked = await preferences.updateOne(filter, { $inc: { google_work_fence: 1 } }, { session });
        if (locked.matchedCount !== 1) throw disconnectedError();
        return importLocations(session);
      });
    } catch (error) {
      if (!isStandaloneTransactionError(error)) throw error;
      if (!await preferences.findOne(filter)) throw disconnectedError();
      responseData = await importLocations();
    }

    await auditSuccess(req, "google.locations.import", {
      target_type: "location",
      provider: "google",
      metadata: { accountName, integration_id: integ.id, ...responseData },
    });

    return sendSuccess(res, { data: responseData, message: 'Google locations imported' })
  } catch (err) {
    console.error('[integrations.google/locations.import] failed', err?.status || '', err?.code || err?.name)
    await auditFailure(req, "google.locations.import", {
      target_type: "location",
      provider: "google",
      metadata: { reason: err?.message || "locations_import_failed", status: err?.status || null },
    });
    const status = Number(err?.http_status || err?.status || 502);
    return googleError(res, status, err?.code || 'locations_import_failed', status < 500 ? err.message : 'Unable to import Google locations')
  }
})

export default router
