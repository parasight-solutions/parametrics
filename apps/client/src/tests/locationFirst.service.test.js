import { expect, test, vi } from "vitest";
import api from "../services/api.service";
import { googleSelectionEndpoints, locationEndpoints } from "../services/locationFirst.service";
import { recurrenceEndpoints } from "../services/recurrence.service";

vi.mock("./api.service", () => ({
  default: { get: vi.fn(), put: vi.fn(), post: vi.fn() },
}));

test("selected location reads preserve scope, account binding, and cancellation", () => {
  const { signal } = new AbortController();
  locationEndpoints.getSelectedLocations(signal);
  expect(api.get).toHaveBeenLastCalledWith("/locations", { params: { scope: "selected" }, signal });
  locationEndpoints.getImportableLocations({ accountName: "accounts/1", integrationId: "int" }, signal);
  expect(api.get).toHaveBeenLastCalledWith("/integrations/google/locations", {
    params: { scope: "selected", accountName: "accounts/1", integrationId: "int" }, signal,
  });
});

test("account selection and import keep the original write payloads", () => {
  const selection = { integrationId: "int", providerAccountName: "accounts/1", expectedVersion: 3 };
  const imported = { accountName: "accounts/1", integrationId: "int", importAll: true };
  googleSelectionEndpoints.saveSelection(selection);
  expect(api.put).toHaveBeenLastCalledWith("/integrations/google/selection", selection);
  locationEndpoints.importLocations(imported);
  expect(api.post).toHaveBeenLastCalledWith("/integrations/google/locations/import", imported);
});

test("Google configuration previews an unsaved account and saves only the selected locations", () => {
  const { signal } = new AbortController();
  googleSelectionEndpoints.getAccountLocations("accounts/2", signal);
  expect(api.get).toHaveBeenLastCalledWith("/integrations/google/locations/preview", {
    params: { accountName: "accounts/2" }, signal,
  });
  const payload = {
    integrationId: "int", providerAccountName: "accounts/2", expectedVersion: 3, locationNames: ["locations/5"],
  };
  googleSelectionEndpoints.saveConfiguration(payload);
  expect(api.post).toHaveBeenLastCalledWith("/integrations/google/configure", payload);
});

test("recurrence reads, profile edits, and planning use the selected location", () => {
  const { signal } = new AbortController();
  recurrenceEndpoints.getPosts({ locationId: "loc", page: 2, perPage: 5 }, signal);
  expect(api.get).toHaveBeenLastCalledWith("/recurrence/posts", { params: { locationId: "loc", page: 2, perPage: 5 }, signal });
  recurrenceEndpoints.saveProfile("loc", { name: "Cafe", keywords: "coffee, , breakfast" });
  expect(api.put).toHaveBeenLastCalledWith("/recurrence/profile",
    { name: "Cafe", keywords: ["coffee", "breakfast"] }, { params: { locationId: "loc" } });
  recurrenceEndpoints.planNow("loc");
  expect(api.post).toHaveBeenLastCalledWith("/recurrence/plan-now", undefined, { params: { locationId: "loc" } });
});
