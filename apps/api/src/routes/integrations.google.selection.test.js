import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeSelectedAccountResourceName,
  previewGoogleLocations,
  resolvePreviewAccount,
  resolveSelectedLocationScope,
  selectProviderLocationsForImport,
  upsertSelectedLocationAtomic,
} from "./integrations.google.js";
import { toSelectionState } from "../services/googleSelection.js";
import {
  resolveConfigurationLocations,
  saveGoogleConfiguration,
  validateLocationNames,
} from "../services/googleConfiguration.js";

const integration = {
  id: "int-1", user_id: "user-1", provider: "google", provider_subject: "sub-1", active: true,
};

test("preview validates the canonical identity and requested account independently of the saved account", async () => {
  const dependencies = {
    getContext: async () => ({
      canonical: { status: "connected", integration },
      selection: { provider_account_name: "accounts/1" },
    }),
    ensureToken: async () => ({ access_token: "token" }),
    fetchAccounts: async () => ({ accounts: [{ name: "accounts/2" }] }),
  };
  const result = await resolvePreviewAccount("user-1", "accounts/2", null, dependencies);
  assert.equal(result.integration.id, "int-1");
  await assert.rejects(resolvePreviewAccount("user-2", "accounts/2", null, dependencies), { code: "reauth_required" });
  await assert.rejects(resolvePreviewAccount("user-1", "accounts/2", "other-id", dependencies), { code: "google_identity_selection_mismatch" });
  await assert.rejects(resolvePreviewAccount("user-1", "accounts/3", null, dependencies), { code: "google_account_not_accessible" });
});

test("preview distinguishes selected locations from claimed bindings without exposing another identity", async () => {
  const response = await previewGoogleLocations("user-1", "accounts/2", {
    resolveAccount: async () => ({ integration, access_token: "token" }),
    fetchLocations: async (token, account) => {
      assert.equal(token, "token");
      assert.equal(account, "accounts/2");
      return { locations: [
        { name: "locations/1", title: "One", storefrontAddress: { locality: "Pune" } },
        { name: "locations/2", title: "Two" },
      ] };
    },
    collection: async (name) => {
      if (name === "google_user_preferences") return { findOne: async () => ({
        workspaces: [{ integration_id: "int-1", provider_subject: "sub-1", provider_account_name: "accounts/2", location_names: [] }],
      }) };
      assert.equal(name, "locations");
      return {
        find: (filter) => {
          assert.deepEqual(filter, {
            provider: "google", provider_location_name: { $in: ["locations/1", "locations/2"] },
          });
          return { toArray: async () => [
            { provider_location_name: "locations/1", user_id: "other-user", integration_id: "other-identity", provider_account_name: "accounts/999" },
            { provider_location_name: "locations/2", user_id: "user-1", integration_id: "int-1", provider_account_name: "accounts/2" },
          ] };
        },
      };
    },
  });
  assert.deepEqual(response.map(({ title, address, imported }) => ({ title, address, imported })), [
    { title: "One", address: "Pune", imported: false },
    { title: "Two", address: null, imported: true },
  ]);
  assert.equal(response[0].bindingConflict, true);
  assert.equal(response[1].selected, false);
  assert.equal(JSON.stringify(response).includes("other-identity"), false);
});

test("configure accepts only unique, accessible locations and rejects the entire invalid selection", () => {
  for (const names of [[], ["locations/1", "locations/1"], ["accounts/2/locations/1"], [1]]) {
    assert.throws(() => validateLocationNames(names), { status: 400 });
  }
  const available = [{ name: "locations/1" }, { name: "locations/2" }];
  assert.deepEqual(resolveConfigurationLocations(available, validateLocationNames(["locations/2"])), [available[1]]);
  assert.throws(() => resolveConfigurationLocations(available, ["locations/1", "locations/3"]), { status: 403 });
});

function configurationStore({ rows = [], failInsert, integrations = [integration] } = {}) {
  let state = { selection: null, rows };
  let pending = Promise.resolve();
  const dependencies = {
    collection: async (name) => name === "google_user_preferences" ? {
      findOne: async ({ user_id }, { session }) => session.selection?.user_id === user_id ? session.selection : null,
      insertOne: async (selection, { session }) => { session.selection = selection; },
      updateOne: async ({ user_id, version }, { $set }, { session }) => {
        if (session.selection?.user_id !== user_id || session.selection?.version !== version) return { matchedCount: 0 };
        session.selection = { ...session.selection, ...$set };
        return { matchedCount: 1 };
      },
    } : {
      find: ({ provider, provider_location_name }, { session }) => ({
        toArray: async () => session.rows.filter((row) =>
          row.provider === provider && provider_location_name.$in.includes(row.provider_location_name)),
      }),
      updateOne: async (binding, { $set }, { session }) => {
        const row = session.rows.find((candidate) => Object.entries(binding).every(([key, value]) => candidate[key] === value));
        if (!row) return { matchedCount: 0 };
        Object.assign(row, $set);
        return { matchedCount: 1 };
      },
      insertOne: async (row, { session }) => {
        if (row.provider_location_name === failInsert?.name) throw failInsert.error;
        session.rows.push(row);
      },
    },
    listIntegrations: async () => integrations,
    transaction: (operation) => {
      const work = pending.then(async () => {
        const session = structuredClone(state);
        const result = await operation(session);
        state = session;
        return result;
      });
      pending = work.catch(() => {});
      return work;
    },
  };
  return {
    save: (options = {}) => saveGoogleConfiguration({
      userId: "user-1", accountName: "accounts/1", integration,
      locations: [{ name: "locations/1", title: "One" }], ...options,
    }, dependencies),
    snapshot: () => structuredClone(state),
  };
}

test("configure imports only selected locations, safely replays and preserves existing IDs and metadata", async () => {
  const store = configurationStore();
  assert.equal((await store.save()).selection.version, 1);
  const first = store.snapshot();
  const id = first.rows[0].id;
  assert.match(id, /^[\da-f-]{36}$/);
  assert.equal((await store.save()).imports.unchanged, 1);
  assert.equal((await store.save({ expectedVersion: 1 })).selection.version, 1);
  assert.deepEqual(store.snapshot(), first);

  const added = await store.save({
    expectedVersion: 1,
    locations: [{ name: "locations/1", title: "Updated" }, { name: "locations/2" }],
  });
  assert.equal(added.selection.version, 2);
  assert.deepEqual(added.imports, { inserted: 1, updated: 1, unchanged: 0 });
  assert.equal(store.snapshot().rows[0].id, id);
  await store.save({ expectedVersion: 2, locations: [{ name: "locations/2" }] });
  const switched = await store.save({ expectedVersion: 3, accountName: "accounts/2", locations: [{ name: "locations/3" }] });
  assert.equal(switched.selection.providerAccountName, "accounts/2");
  assert.equal(store.snapshot().rows[0].provider_account_name, "accounts/1");
  assert.deepEqual(store.snapshot().rows.map((row) => row.provider_location_name), ["locations/1", "locations/2", "locations/3"]);
});

test("configure rejects missing and stale versions, including a second browser saving different locations", async () => {
  const store = configurationStore();
  const results = await Promise.allSettled([
    store.save(),
    store.save({ accountName: "accounts/2", locations: [{ name: "locations/2" }] }),
  ]);
  assert.equal(results[0].status, "fulfilled");
  assert.equal(results[1].reason.code, "selection_version_required");
  await store.save({ expectedVersion: 1, locations: [{ name: "locations/2" }] });
  await assert.rejects(store.save({ expectedVersion: 1 }), { code: "selection_version_conflict" });
  assert.equal(store.snapshot().selection.version, 2);
});

test("configure aborts all writes on binding conflicts, duplicate-key races and later database failures", async () => {
  for (const conflict of [{ user_id: "other-user" }, { provider_account_name: "accounts/2" }, { integration_id: "other-integration" }]) {
    const row = { _id: "original", provider: "google", user_id: "user-1", integration_id: "int-1",
      provider_account_name: "accounts/1", provider_location_name: "locations/1", ...conflict };
    const store = configurationStore({ rows: [row] });
    await assert.rejects(store.save(), { code: "google_location_binding_conflict" });
    assert.deepEqual(store.snapshot(), { selection: null, rows: [row] });
  }
  for (const code of [11000, 123]) {
    const failInsert = { name: "locations/2", error: Object.assign(new Error("write failed"), { code }) };
    const store = configurationStore({ failInsert });
    await assert.rejects(store.save({ locations: [{ name: "locations/1" }, { name: "locations/2" }] }),
      { code: code === 11000 ? "google_location_binding_conflict" : code });
    assert.deepEqual(store.snapshot(), { selection: null, rows: [] });
    assert.equal((await store.save()).selection.version, 1);
  }
});

test("configure rechecks canonical integration inside the transaction before writes", async () => {
  const store = configurationStore({ integrations: [{ ...integration, needs_reauth: true }] });
  await assert.rejects(store.save(), { code: "google_identity_selection_mismatch" });
  assert.deepEqual(store.snapshot(), { selection: null, rows: [] });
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
