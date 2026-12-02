// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import GoogleAccountSelection from "../../../../shared/GoogleAccountSelection";

afterEach(cleanup);

test("refreshes stale selection on a version conflict and gates import while discovery is disabled", async () => {
  let version = 2;
  const refresh = vi.fn();
  const request = vi.fn(async (path, options) => {
    if (options?.method === "PUT") {
      expect(options.body).toEqual({ integrationId: "canonical", providerAccountName: "accounts/2", expectedVersion: 2 });
      version = 3;
      throw { errors: [{ code: "selection_version_conflict" }] };
    }
    if (path.endsWith("/selection")) return { data: {
      version, connected: true, integrationId: "canonical", selectionStatus: "valid",
      providerAccountName: version === 2 ? "accounts/1" : "accounts/2", locationFirstDiscovery: false,
    } };
    if (path.endsWith("/accounts?scope=selected")) return { data: { accounts: [
      { name: "accounts/1", integration_id: "canonical" },
      { name: "accounts/2", integration_id: "canonical" },
      { name: "accounts/3", integration_id: "historical" },
    ] } };
    return { data: { locations: [{ name: "locations/1", title: "Local location" }] } };
  });
  render(<GoogleAccountSelection request={request} connectUrl="/connect" onScopeChange={refresh} />);
  const select = await screen.findByRole("combobox");
  const save = screen.getByRole("button", { name: "Save account" });
  await waitFor(() => expect(save.disabled).toBe(false));
  expect(screen.queryByRole("option", { name: "accounts/3" })).toBeNull();
  expect(screen.queryByRole("button", { name: /import/i })).toBeNull();
  fireEvent.change(select, { target: { value: "accounts/2" } });
  fireEvent.click(save);
  await screen.findByText("Selected account: accounts/2");
  expect(screen.getByText(/changed elsewhere/)).toBeTruthy();
  expect(refresh).toHaveBeenCalledOnce();
});
