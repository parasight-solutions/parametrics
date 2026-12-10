// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import Integrations from "../pages/private/Integrations";
import { useNotify } from "../context/notification/useNotify";
import { useLocation } from "../context/location/useLocation";
import { integrationsEndpoints } from "../services/integrations.service";

vi.mock("../context/notification/useNotify", () => ({ useNotify: vi.fn() }));
vi.mock("../context/location/useLocation", () => ({ useLocation: vi.fn() }));
vi.mock("../services/integrations.service", () => ({
  googleConnectUrl: "/google/connect",
  integrationsEndpoints: {
    getSelection: vi.fn(),
    getConnections: vi.fn(),
    switchIdentity: vi.fn(),
    getAccounts: vi.fn(),
    getAccountLocations: vi.fn(),
    saveConfiguration: vi.fn(),
    disconnectGoogle: vi.fn(),
  },
}));
vi.mock("../components/ui/CustomSelect", () => ({
  default: ({ id, value, onChange, options, disabled }) => (
    <select id={id} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      <option value="">Select an account</option>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  ),
}));

const connection = { connected: true, integrationId: "canonical", identityEmail: "owner@example.test" };
const accounts = [{ name: "accounts/1", accountName: "Account One" }, { name: "accounts/2", accountName: "Account Two" }];
const savedAccount = { ...connection, providerAccountName: "accounts/1", version: 1 };
const locations = [
  { name: "locations/1", title: "Cafe", address: "Pune", imported: true },
  { name: "locations/2", title: "Bakery", imported: false },
];
const endpoints = integrationsEndpoints;
const notify = { msgSuccess: vi.fn(), msgError: vi.fn(), msgWarning: vi.fn() };
const refreshLocations = vi.fn();
let root;
let container;

const button = (label) => [...container.querySelectorAll("button")].find(({ textContent }) => textContent.trim() === label);
const checkboxes = () => [...container.querySelectorAll("[type=checkbox]")];

async function render(selection = savedAccount) {
  endpoints.getSelection.mockResolvedValue({ data: selection });
  await act(async () => root.render(<MemoryRouter><Integrations /></MemoryRouter>));
}

async function changeAccount(accountName) {
  await act(async () => {
    const select = container.querySelector("#google-account");
    select.value = accountName;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function click(element) {
  await act(async () => element.click());
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  useNotify.mockReturnValue({ notify });
  useLocation.mockReturnValue({ refreshLocations });
  endpoints.getConnections.mockResolvedValue({ data: { connections: [
    { id: "canonical", email: "owner@example.test", status: "connected", savedAccountCount: 1 },
  ] } });
  endpoints.getAccounts.mockResolvedValue({ data: { accounts } });
  endpoints.getAccountLocations.mockResolvedValue({ data: { locations } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("loads locations before the first save and sends only the checked locations in one request", async () => {
  const newLocations = locations.map((location) => ({ ...location, imported: false }));
  endpoints.getAccountLocations.mockResolvedValue({ data: { locations: newLocations } });
  await render(connection);
  expect(container.textContent).toContain("owner@example.test");
  expect(endpoints.getAccountLocations).not.toHaveBeenCalled();
  await changeAccount("accounts/1");
  expect(endpoints.getAccountLocations).toHaveBeenCalledWith({ accountName: "accounts/1", integrationId: "canonical" }, expect.any(AbortSignal));
  expect(button("Save Configuration").disabled).toBe(true);
  expect(refreshLocations).not.toHaveBeenCalled();
  await click(checkboxes()[1]);
  endpoints.saveConfiguration.mockResolvedValue({ data: { selection: savedAccount } });
  endpoints.getSelection.mockResolvedValue({ data: savedAccount });
  await click(button("Save Configuration"));
  expect(endpoints.saveConfiguration).toHaveBeenCalledExactlyOnceWith({
    integrationId: "canonical", providerAccountName: "accounts/1", locationNames: ["locations/2"],
  });
  expect(endpoints.getSelection).toHaveBeenCalledTimes(1);
  expect(refreshLocations).toHaveBeenCalledTimes(1);
  expect(notify.msgSuccess).toHaveBeenCalledTimes(1);
  expect(checkboxes()[1].closest("label").textContent).toContain("Imported");
});

test("checks imported locations by default and lets users select or clear the full list", async () => {
  await render();
  expect(checkboxes().map(({ checked }) => checked)).toEqual([true, false]);
  expect(checkboxes()[0].closest("label").textContent).toContain("Pune");
  expect(checkboxes()[0].closest("label").textContent).toContain("Imported");
  await click(button("Select All"));
  expect(checkboxes().every(({ checked }) => checked)).toBe(true);
  expect(container.textContent).toContain("2 of 2 selected");
  await click(button("Deselect All"));
  expect(checkboxes().some(({ checked }) => checked)).toBe(false);
  expect(button("Save Configuration").disabled).toBe(true);
  expect(checkboxes()[0].closest("label").textContent).toContain("Imported");
});

test("cancels stale previews and restores server-reported selections when returning to an account", async () => {
  const slow = Promise.withResolvers();
  endpoints.getAccountLocations
    .mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce({ data: { locations: [] } })
    .mockResolvedValueOnce({ data: { locations } });
  await render();
  const signal = endpoints.getAccountLocations.mock.calls[0][1];
  await changeAccount("accounts/2");
  expect(signal.aborted).toBe(true);
  await act(async () => slow.resolve({ data: { locations } }));
  expect(checkboxes()).toHaveLength(0);
  expect(container.textContent).toContain("No locations are available");
  expect(container.textContent).toContain("Saved account Account One");
  expect(button("Save Configuration").disabled).toBe(true);
  await changeAccount("accounts/1");
  expect(checkboxes().map(({ checked }) => checked)).toEqual([true, false]);
  expect(endpoints.saveConfiguration).not.toHaveBeenCalled();
  expect(refreshLocations).not.toHaveBeenCalled();
});

test("preserves checked locations on provider errors and refreshes the version after conflicts", async () => {
  await render();
  await click(checkboxes()[1]);
  endpoints.saveConfiguration
    .mockRejectedValueOnce({ message: "Location no longer accessible" })
    .mockRejectedValueOnce({ errors: [{ code: "selection_version_conflict" }] });
  await click(button("Save Configuration"));
  expect(notify.msgError).toHaveBeenCalledWith("Location no longer accessible");
  endpoints.getSelection.mockResolvedValue({
    data: { ...savedAccount, providerAccountName: "accounts/2", version: 2 },
  });
  await click(button("Save Configuration"));
  expect(notify.msgWarning).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("Saved account Account Two");
  expect(checkboxes().map(({ checked }) => checked)).toEqual([true, false]);
  expect(notify.msgSuccess).not.toHaveBeenCalled();
  expect(refreshLocations).toHaveBeenCalledOnce();
});

test("confirms disconnect, disables repeated submits and reloads account and location state", async () => {
  await render({ ...savedAccount, canDisconnect: true });
  const dialog = container.querySelector("dialog");
  const confirm = () => [...dialog.querySelectorAll("button")].at(-1);
  await click(button("Disconnect Google"));
  expect(dialog.open).toBe(true);
  expect(dialog.textContent).toContain("Missed posts will need to be rescheduled");
  await click(button("Cancel"));
  expect(dialog.open).toBe(false);
  expect(endpoints.disconnectGoogle).not.toHaveBeenCalled();

  const pending = Promise.withResolvers();
  endpoints.disconnectGoogle.mockReturnValueOnce(pending.promise);
  await click(button("Disconnect Google"));
  await click(confirm());
  expect(confirm().disabled).toBe(true);
  await click(confirm());
  expect(endpoints.disconnectGoogle).toHaveBeenCalledExactlyOnceWith({ integrationId: "canonical", expectedVersion: 1 });
  const disconnected = { connected: false, selectionStatus: "disconnected", version: 2, canDisconnect: false };
  endpoints.getSelection.mockResolvedValue({ data: disconnected });
  await act(async () => pending.resolve({ data: disconnected, message: "Disconnected" }));
  expect(dialog.open).toBe(false);
  expect(button("Connect another Google identity")).toBeDefined();
  expect(checkboxes()).toHaveLength(0);
  expect(endpoints.getSelection).toHaveBeenCalledTimes(2);
  expect(refreshLocations).toHaveBeenCalledOnce();
  expect(notify.msgSuccess).toHaveBeenCalledWith("Disconnected");
});

test("handles a reauth-required connection, allows retry and reloads a conflict without a success toast", async () => {
  await render({ ...savedAccount, connected: false, selectionStatus: "revalidation_required", canDisconnect: true });
  endpoints.disconnectGoogle
    .mockRejectedValueOnce({ statusCode: 503, message: "Temporarily unavailable" })
    .mockRejectedValueOnce({ statusCode: 409, message: "Selection changed" });
  await click(button("Disconnect Google"));
  const dialog = container.querySelector("dialog");
  await click([...dialog.querySelectorAll("button")].at(-1));
  expect(dialog.querySelector("[role=alert]").textContent).toBe("Temporarily unavailable");
  expect(dialog.open).toBe(true);
  endpoints.getSelection.mockResolvedValue({ data: { ...savedAccount, canDisconnect: true, version: 2 } });
  await click([...dialog.querySelectorAll("button")].at(-1));
  expect(dialog.open).toBe(false);
  expect(notify.msgWarning).toHaveBeenCalledWith("Selection changed");
  expect(notify.msgSuccess).not.toHaveBeenCalled();
  expect(refreshLocations).toHaveBeenCalledOnce();
});

test("allows explicit identity choice when there is no migrated active selection", async () => {
  await render({ connected: false, canDisconnect: false, selectionStatus: "migration_required" });
  expect(container.textContent).toContain("Choose the Google identity you want to use");
  expect(button("Use identity")).toBeDefined();
  expect(button("Connect another Google identity")).toBeDefined();
});

test("restores each identity's saved account and checks only saved, nonconflicting locations", async () => {
  endpoints.getConnections.mockResolvedValue({ data: { connections: [
    { id: "canonical", email: "owner@example.test", status: "connected", savedAccountCount: 1 },
    { id: "second", email: "another@example.test", status: "connected", savedAccountCount: 1 },
  ] } });
  const second = { connected: true, integrationId: "second", providerAccountName: "accounts/2", version: 2 };
  endpoints.switchIdentity.mockResolvedValueOnce({ data: second })
    .mockResolvedValueOnce({ data: { ...savedAccount, version: 3 } });
  endpoints.getAccountLocations.mockImplementation(async ({ integrationId }) => ({
    data: { locations: integrationId === "second" ? [
      { name: "locations/3", title: "Saved B", imported: true, selected: true },
      { name: "locations/2", title: "Already bound", bindingConflict: true },
    ] : locations },
  }));
  await render();
  await click(button("Use identity"));
  expect(endpoints.switchIdentity).toHaveBeenNthCalledWith(1, { integrationId: "second", expectedVersion: 1 });
  expect(container.querySelector("#google-account").value).toBe("accounts/2");
  expect(checkboxes().map(({ checked, disabled }) => [checked, disabled])).toEqual([[true, false], [false, true]]);
  expect(container.textContent).not.toContain("Cafe");
  await click(button("Use identity"));
  expect(endpoints.switchIdentity).toHaveBeenNthCalledWith(2, { integrationId: "canonical", expectedVersion: 2 });
  expect(container.querySelector("#google-account").value).toBe("accounts/1");
  expect(container.textContent).toContain("Cafe");
  expect(endpoints.disconnectGoogle).not.toHaveBeenCalled();
  expect(refreshLocations).toHaveBeenCalledTimes(2);
});
