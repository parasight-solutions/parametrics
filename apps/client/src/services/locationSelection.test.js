import { describe, expect, it } from "vitest";
import { accountsForIdentity, isSelectionConflict, selectionPayload } from "../../../shared/locationSelection.js";

describe("canonical Google selection", () => {
  it("limits account options to the canonical identity, including shared accounts", () => {
    const unrelated = { name: "accounts/1", integration_id: "historical" };
    const shared = { name: "accounts/2", integration_id: "historical", owners: [{ integration_id: "canonical" }] };
    expect(accountsForIdentity([unrelated, shared], "canonical")).toEqual([shared]);
    expect(accountsForIdentity([unrelated, shared], null)).toEqual([]);
  });
  it("omits version for creation and sends the last observed version for updates", () => {
    expect(selectionPayload({ integrationId: "canonical", version: null }, "accounts/1")).toEqual({
      integrationId: "canonical", providerAccountName: "accounts/1",
    });
    expect(selectionPayload({ integrationId: "canonical", version: 3 }, "accounts/2").expectedVersion).toBe(3);
    expect(isSelectionConflict({ errors: [{ code: "selection_version_conflict" }] })).toBe(true);
    expect(isSelectionConflict({ code: "google_account_not_accessible" })).toBe(false);
  });
});
