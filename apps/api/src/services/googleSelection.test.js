import assert from "node:assert/strict";
import test from "node:test";

import {
  getGoogleSelection,
  resolveCanonicalGoogleIntegration,
  saveGoogleSelection,
} from "./googleSelection.js";

function memoryCollection(initial = null) {
  let doc = initial ? { ...initial } : null;
  return {
    async findOne(query) {
      if (!doc) return null;
      return Object.entries(query).every(([key, value]) => doc[key] === value) ? { ...doc } : null;
    },
    async insertOne(value) {
      if (doc) throw Object.assign(new Error("duplicate"), { code: 11000 });
      doc = { ...value };
      return { acknowledged: true };
    },
    async findOneAndUpdate(query, update) {
      if (!doc || !Object.entries(query).every(([key, value]) => doc[key] === value)) return { value: null };
      doc = { ...doc, ...update.$set, version: doc.version + update.$inc.version };
      return { value: { ...doc } };
    },
    snapshot: () => doc && { ...doc },
  };
}

const integration = { id: "int-1", user_id: "user-1", provider: "google", provider_subject: "sub-1", active: true };

test("getGoogleSelection returns null when no selection exists", async () => {
  assert.equal(await getGoogleSelection("user-1", { collection: memoryCollection() }), null);
});

test("saveGoogleSelection atomically creates version one", async () => {
  const collection = memoryCollection();
  const result = await saveGoogleSelection({ userId: "user-1", integration, providerAccountName: "accounts/1", collection, now: new Date("2026-12-01T00:00:00Z") });
  assert.equal(result.version, 1);
  assert.equal(collection.snapshot().provider_subject, "sub-1");
});

test("saveGoogleSelection requires expectedVersion for an existing selection", async () => {
  const collection = memoryCollection({ user_id: "user-1", integration_id: "int-1", provider_subject: "sub-1", provider_account_name: "accounts/1", version: 1 });
  await assert.rejects(saveGoogleSelection({ userId: "user-1", integration, providerAccountName: "accounts/2", collection }), (error) => error.status === 428 && error.code === "selection_version_required");
});

test("saveGoogleSelection increments the version using a compare-and-set write", async () => {
  const collection = memoryCollection({ user_id: "user-1", integration_id: "int-1", provider_subject: "sub-1", provider_account_name: "accounts/1", version: 1 });
  const result = await saveGoogleSelection({ userId: "user-1", integration, providerAccountName: "accounts/2", expectedVersion: 1, collection });
  assert.equal(result.version, 2);
  assert.equal(result.provider_account_name, "accounts/2");
});

test("saveGoogleSelection rejects stale versions", async () => {
  const collection = memoryCollection({ user_id: "user-1", integration_id: "int-1", provider_subject: "sub-1", provider_account_name: "accounts/1", version: 2 });
  await assert.rejects(saveGoogleSelection({ userId: "user-1", integration, providerAccountName: "accounts/2", expectedVersion: 1, collection }), (error) => error.status === 409 && error.code === "selection_version_conflict");
});

test("concurrent first selections translate duplicate keys to a conflict", async () => {
  let inserted = false;
  const collection = {
    findOne: async () => null,
    insertOne: async () => {
      if (inserted) throw Object.assign(new Error("duplicate"), { code: 11000 });
      inserted = true;
    },
  };
  await saveGoogleSelection({ userId: "user-1", integration, providerAccountName: "accounts/1", collection });
  await assert.rejects(saveGoogleSelection({ userId: "user-1", integration, providerAccountName: "accounts/2", collection }), (error) => error.status === 409 && error.code === "selection_version_conflict");
});

test("resolveCanonicalGoogleIntegration reports multiple subjects as migration required", () => {
  const result = resolveCanonicalGoogleIntegration([
    integration,
    { ...integration, id: "int-2", provider_subject: "sub-2" },
  ]);
  assert.equal(result.status, "migration_required");
  assert.equal(result.integration, null);
});

test("resolveCanonicalGoogleIntegration honors an explicit matching selection across multiple subjects", () => {
  const selected = { ...integration, id: "int-approved", provider_subject: "sub-approved" };
  const result = resolveCanonicalGoogleIntegration([
    integration,
    { ...integration, id: "int-old", provider_subject: "sub-old", is_active: true },
    selected,
  ], {
    integration_id: "int-approved",
    provider_subject: "sub-approved",
    provider_account_name: "accounts/1",
    validated_at: new Date("2026-12-02T00:00:00Z"),
    version: 1,
  });
  assert.equal(result.status, "connected");
  assert.equal(result.integration.id, "int-approved");
});

test("resolveCanonicalGoogleIntegration does not let an unvalidated selection disambiguate identities", () => {
  const selected = { ...integration, id: "int-approved", provider_subject: "sub-approved" };
  const result = resolveCanonicalGoogleIntegration([
    integration,
    selected,
  ], {
    integration_id: "int-approved",
    provider_subject: "sub-approved",
    provider_account_name: "accounts/1",
    version: 1,
  });
  assert.equal(result.status, "migration_required");
  assert.equal(result.integration, null);
});

test("resolveCanonicalGoogleIntegration does not honor an explicit selection whose integration is unusable", () => {
  const result = resolveCanonicalGoogleIntegration([
    integration,
    { ...integration, id: "int-selected", provider_subject: "sub-selected", needs_reauth: true },
  ], {
    integration_id: "int-selected",
    provider_subject: "sub-selected",
    provider_account_name: "accounts/1",
    version: 1,
  });
  assert.equal(result.status, "connected");
  assert.equal(result.integration.id, "int-1");
});

test("resolveCanonicalGoogleIntegration keeps a selected same-subject integration canonical", () => {
  const result = resolveCanonicalGoogleIntegration([
    integration,
    { ...integration, id: "int-2", is_active: true },
  ], { integration_id: "int-1", provider_subject: "sub-1", validated_at: new Date("2026-12-02T00:00:00Z") });
  assert.equal(result.status, "connected");
  assert.equal(result.integration.id, "int-1");
});
