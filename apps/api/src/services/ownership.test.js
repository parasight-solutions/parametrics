import assert from "node:assert/strict";
import test from "node:test";

import {
  assertResourceMatchesUserLocation,
  buildUserLocationScopeFilter,
  requireUserLocationAccess,
  toApiError,
} from "./ownership.js";

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("toApiError preserves application status code and safe message without arbitrary data", () => {
  const res = response();
  const error = Object.assign(new Error("resource does not match location scope"), {
    status: 409,
    code: "scope_mismatch",
    data: { expected_location_id: "secret-scope", providerBody: { token: "secret" } },
  });

  toApiError(res, error);

  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.body, {
    statusCode: 409,
    message: "resource does not match location scope",
    success: false,
    errors: [{ code: "scope_mismatch", message: "resource does not match location scope" }],
  });
});

test("toApiError redacts unexpected server exception messages", () => {
  const res = response();
  toApiError(res, new Error("MongoServerError mongodb://user:secret@host"));

  assert.deepEqual(res.body, {
    statusCode: 500,
    message: "An unexpected error occurred",
    success: false,
    errors: [{ code: "server_error", message: "An unexpected error occurred" }],
  });
});

function collectionWith(doc) {
  return { findOne: async (query) => {
    if (!doc) return null;
    return Object.entries(query).every(([key, value]) => doc[key] === value) ? doc : null;
  } };
}

const googleLocation = Object.freeze({
  id: "loc-1", user_id: "user-1", provider: "google", status: "active",
  integration_id: "int-1", provider_account_name: "accounts/1",
  provider_location_name: "locations/1",
});

test("requireUserLocationAccess accepts an owned active location without tenancy fields", async () => {
  const result = await requireUserLocationAccess("user-1", "loc-1", {
    provider: "google", locationsCollection: collectionWith(googleLocation),
  });
  assert.equal(result, googleLocation);
  assert.deepEqual(buildUserLocationScopeFilter(result, { status: "published" }), {
    user_id: "user-1", location_id: "loc-1", status: "published",
  });
});

test("requireUserLocationAccess rejects duplicate exact user/location records as ambiguous", async () => {
  const duplicate = { ...googleLocation, integration_id: "int-2" };
  const locationsCollection = {
    find: (query) => ({
      limit: () => ({
        toArray: async () => [googleLocation, duplicate].filter((doc) =>
          Object.entries(query).every(([key, value]) => doc[key] === value)),
      }),
    }),
  };
  await assert.rejects(requireUserLocationAccess("user-1", "loc-1", {
    provider: "google", locationsCollection,
  }), (error) => error.code === "location_ambiguous" && error.status === 409);
});

for (const [name, userId, locationId, doc, options, code] of [
  ["foreign", "user-2", "loc-1", googleLocation, {}, "not_found"],
  ["missing", "user-1", "missing", googleLocation, {}, "not_found"],
  ["disabled", "user-1", "loc-1", { ...googleLocation, status: "disabled" }, {}, "location_disabled"],
  ["provider mismatch", "user-1", "loc-1", googleLocation, { provider: "facebook" }, "not_found"],
]) {
  test(`requireUserLocationAccess rejects ${name} locations`, async () => {
    await assert.rejects(
      requireUserLocationAccess(userId, locationId, { ...options, locationsCollection: collectionWith(doc) }),
      (error) => error.code === code,
    );
  });
}

test("requireUserLocationAccess rejects a foreign integration binding for remote operations", async () => {
  await assert.rejects(requireUserLocationAccess("user-1", "loc-1", {
    provider: "google", requireProviderBinding: true,
    locationsCollection: collectionWith(googleLocation),
    integrationsCollection: collectionWith({ id: "int-1", user_id: "user-2", provider: "google", active: true }),
  }), (error) => error.code === "invalid_provider_binding");
});

test("requireUserLocationAccess validates the canonical Google selection when requested", async () => {
  const preference = {
    user_id: "user-1", integration_id: "int-1", provider_account_name: "accounts/1",
    provider_subject: "subject-1", validated_at: new Date("2026-12-02T00:00:00Z"), version: 1,
  };
  const result = await requireUserLocationAccess("user-1", "loc-1", {
    provider: "google",
    requireProviderBinding: true,
    requireCanonicalSelection: true,
    locationsCollection: collectionWith(googleLocation),
    integrationsCollection: collectionWith({ id: "int-1", user_id: "user-1", provider: "google", provider_subject: "subject-1", active: true }),
    preferencesCollection: collectionWith(preference),
  });
  assert.equal(result.id, "loc-1");

  for (const invalid of [
    null,
    { ...preference, integration_id: "int-2" },
    { ...preference, provider_account_name: "accounts/2" },
    { ...preference, validated_at: null },
  ]) {
    await assert.rejects(requireUserLocationAccess("user-1", "loc-1", {
      provider: "google",
      requireProviderBinding: true,
      requireCanonicalSelection: true,
      locationsCollection: collectionWith(googleLocation),
      integrationsCollection: collectionWith({ id: "int-1", user_id: "user-1", provider: "google", provider_subject: "subject-1", active: true }),
      preferencesCollection: collectionWith(invalid),
    }), (error) => error.code === "canonical_google_selection_mismatch");
  }
});

test("assertResourceMatchesUserLocation rejects cross-user resources", () => {
  assert.throws(
    () => assertResourceMatchesUserLocation({ user_id: "user-2", location_id: "loc-1" }, googleLocation, "post"),
    (error) => error.code === "scope_mismatch",
  );
});
