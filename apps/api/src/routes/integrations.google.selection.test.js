import assert from "node:assert/strict";
import test from "node:test";

import {
  locationFirstSelectionEnabled,
  normalizeSelectedAccountResourceName,
  resolveSelectedLocationScope,
  hasSelectedLocationBindingConflict,
  selectProviderLocationsForImport,
} from "./integrations.google.js";
import { toSelectionState } from "../services/googleSelection.js";

test("location-first Google selection behavior is disabled by default", () => {
  assert.equal(locationFirstSelectionEnabled({}), false);
  assert.equal(locationFirstSelectionEnabled({ LOCATION_FIRST_GOOGLE_SELECTION_ENABLED: "false" }), false);
  assert.equal(locationFirstSelectionEnabled({ LOCATION_FIRST_GOOGLE_SELECTION_ENABLED: "true" }), true);
});

test("selection response includes version and excludes credentials", () => {
  const integration = { id: "int-1", provider_subject: "sub-1", access_token: "secret", refresh_token: "secret" };
  const state = toSelectionState({
    integration_id: "int-1", provider_subject: "sub-1", provider_account_name: "accounts/1",
    validated_at: new Date("2026-12-01T10:00:00.000Z"), version: 4,
  }, { status: "connected", integration });
  assert.equal(state.version, 4);
  assert.equal(state.selectionStatus, "valid");
  assert.equal(JSON.stringify(state).includes("secret"), false);
});

test("selection API accepts only an exact Google account resource name", () => {
  assert.equal(normalizeSelectedAccountResourceName("accounts/123"), "accounts/123");
  assert.throws(() => normalizeSelectedAccountResourceName("123"), (error) => error.code === "invalid_google_account");
});

test("selected location scope rejects a forged compatibility account", async () => {
  await assert.rejects(resolveSelectedLocationScope("user-1", "accounts/2", null, {
    getSelection: async () => ({ integration_id: "int-1", provider_subject: "sub-1", provider_account_name: "accounts/1" }),
  }), (error) => error.code === "google_account_selection_mismatch");
});

test("selected location scope revalidates provider access and returns only persisted scope", async () => {
  const result = await resolveSelectedLocationScope("user-1", null, null, {
    getSelection: async () => ({ integration_id: "int-1", provider_subject: "sub-1", provider_account_name: "accounts/1" }),
    getIntegration: async () => ({ id: "int-1", user_id: "user-1", provider: "google", provider_subject: "sub-1", active: true }),
    ensureToken: async () => ({ access_token: "token" }),
    fetchAccounts: async () => ({ accounts: [{ name: "accounts/1" }] }),
  });
  assert.equal(result.accountName, "accounts/1");
  assert.equal(result.integrationId, "int-1");
});

test("selected-account import preserves and reports contradictory location bindings", () => {
  assert.equal(hasSelectedLocationBindingConflict({ integration_id: "int-2", provider_account_name: "accounts/1" }, { integrationId: "int-1", accountName: "accounts/1" }), true);
  assert.equal(hasSelectedLocationBindingConflict({ integration_id: "int-1", provider_account_name: "accounts/1" }, { integrationId: "int-1", accountName: "accounts/1" }), false);
});

test("selected-account import requires selected locations or explicit importAll", () => {
  const rows = [{ name: "locations/1" }, { name: "locations/2" }];
  assert.deepEqual(selectProviderLocationsForImport(rows, { locationNames: ["locations/2"] }, true), [{ name: "locations/2" }]);
  assert.deepEqual(selectProviderLocationsForImport(rows, { importAll: true }, true), rows);
  assert.throws(() => selectProviderLocationsForImport(rows, {}, true), (error) => error.code === "google_location_import_scope_required");
  assert.deepEqual(selectProviderLocationsForImport(rows, {}, false), rows);
});
