import test from "node:test";
import assert from "node:assert/strict";
import { selectedLocationFilter, serializeLocationForList } from "./locations.js";

test("selected locations are scoped to the persisted account and exact identity", () => {
  const selection = { version: 1, validated_at: new Date(), provider_account_name: "accounts/17",
    integration_id: "canonical", provider_subject: "subject" };
  const integration = { id: "canonical", user_id: "owner", provider_subject: "subject" };
  assert.deepEqual(selectedLocationFilter("owner", selection, integration), {
    user_id: "owner", provider: "google", integration_id: "canonical",
    provider_account_name: "accounts/17", active: { $ne: false },
    status: { $nin: ["inactive", "deleted", "disabled"] },
  });
  assert.equal(selectedLocationFilter("other", selection, integration), null);
  assert.equal(selectedLocationFilter("owner", selection, { ...integration, id: "historical" }), null);
  assert.equal(selectedLocationFilter("owner", selection, { ...integration, needs_reauth: true }), null);
});

test("location list exposes completed sync metadata but hides active lease fields", () => {
  const location = serializeLocationForList({
    id: "loc-1",
    post_sync: {
      operation_id: "secret-operation",
      operation_expires_at: new Date(),
      last_success_at: new Date("2026-11-19T12:00:00Z"),
      last_inserted_count: 2,
      internal_future_field: "must-not-leak",
    },
  });
  assert.equal(location.post_sync.last_inserted_count, 2);
  assert.equal(location.post_sync.operation_id, undefined);
  assert.equal(location.post_sync.operation_expires_at, undefined);
  assert.equal(location.post_sync.internal_future_field, undefined);
});
