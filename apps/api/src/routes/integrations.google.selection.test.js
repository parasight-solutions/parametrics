import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeSelectedAccountResourceName,
  resolveSelectedLocationScope,
  selectProviderLocationsForImport,
  upsertSelectedLocationAtomic,
} from "./integrations.google.js";
import { toSelectionState } from "../services/googleSelection.js";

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
    getSelection: async () => ({ integration_id: "int-1", provider_subject: "sub-1",
      provider_account_name: "accounts/1", version: 1, validated_at: new Date() }),
    getIntegration: async () => ({ id: "int-1", user_id: "user-1", provider: "google", provider_subject: "sub-1", active: true }),
    ensureToken: async () => ({ access_token: "token" }),
    fetchAccounts: async () => ({ accounts: [{ name: "accounts/1" }] }),
  });
  assert.equal(result.accountName, "accounts/1");
  assert.equal(result.integrationId, "int-1");
});

test("unvalidated selections cannot list or import provider locations", async () => {
  await assert.rejects(resolveSelectedLocationScope("user-1", null, null, {
    getSelection: async () => ({ integration_id: "int-1", provider_subject: "sub-1", provider_account_name: "accounts/1" }),
    getIntegration: async () => assert.fail("must reject before retrieving provider credentials"),
  }), { code: "google_selection_revalidation_required" });
});

test("selected-account import requires selected locations or explicit importAll", () => {
  const rows = [{ name: "locations/1" }, { name: "locations/2" }];
  assert.deepEqual(selectProviderLocationsForImport(rows, { locationNames: ["locations/2"] }, true), [{ name: "locations/2" }]);
  assert.deepEqual(selectProviderLocationsForImport(rows, { importAll: true }, true), rows);
  assert.throws(() => selectProviderLocationsForImport(rows, {}, true), (error) => error.code === "google_location_import_scope_required");
});

test("selected-account location import uses one binding-conditional upsert", async () => {
  let observed;
  const collection = {
    updateOne: async (filter, update, options) => {
      observed = { filter, update, options };
      return { matchedCount: 0, upsertedCount: 1 };
    },
  };
  const result = await upsertSelectedLocationAtomic({
    collection,
    identity: { user_id: "u1", provider: "google", provider_location_name: "locations/1" },
    document: { integration_id: "i1", provider_account_name: "accounts/1", title: "One" },
    newId: "stable-new-id",
    now: new Date("2026-12-01T00:00:00.000Z"),
  });
  assert.equal(result, "inserted");
  assert.equal(observed.options.upsert, true);
  assert.equal(observed.update.$setOnInsert.id, "stable-new-id");
  assert.deepEqual(observed.filter.$and[0].$or[0], { integration_id: "i1" });
});

test("selected-account location import distinguishes updates and duplicate-key race conflicts", async () => {
  const updated = await upsertSelectedLocationAtomic({
    collection: { updateOne: async () => ({ matchedCount: 1, upsertedCount: 0 }) },
    identity: { user_id: "u1", provider: "google", provider_location_name: "locations/1" },
    document: { integration_id: "i1", provider_account_name: "accounts/1" },
    newId: "unused",
  });
  assert.equal(updated, "updated");
  const conflicted = await upsertSelectedLocationAtomic({
    collection: { updateOne: async () => { throw Object.assign(new Error("duplicate"), { code: 11000 }); } },
    identity: { user_id: "u1", provider: "google", provider_location_name: "locations/1" },
    document: { integration_id: "i2", provider_account_name: "accounts/2" },
    newId: "unused",
  });
  assert.equal(conflicted, "conflict");
});
