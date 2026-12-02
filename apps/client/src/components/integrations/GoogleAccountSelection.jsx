import CustomSelect from "../ui/CustomSelect";
import CustomButton from "../ui/CustomButton";
import FormField from "../ui/FormField";
import { useEffect, useState } from "react";
import {
  accountsForIdentity,
  isSelectionConflict,
  selectionPayload,
} from "../../services/locationSelection.js";

export default function GoogleAccountSelection({
  request,
  connectUrl,
  onScopeChange,
}) {
  const [state, setState] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [choice, setChoice] = useState("");
  const [locations, setLocations] = useState([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const base = "/integrations/google";

  async function load(signal) {
    const { data } = await request(base + "/selection", { signal });
    if (signal?.aborted) return;
    setState(data);
    setChoice(data.providerAccountName || "");
    setLocations([]);
    setAccounts([]);
    if (!data.connected || data.selectionStatus === "migration_required")
      return;
    const { data: accessible } = await request(
      base + "/accounts?scope=selected",
      { signal },
    );
    if (signal?.aborted) return;
    setAccounts(
      accountsForIdentity(accessible.accounts || [], data.integrationId),
    );
    if (data.selectionStatus === "valid") {
      const query = new URLSearchParams({
        scope: "selected",
        accountName: data.providerAccountName,
        integrationId: data.integrationId,
      });
      const { data: listed } = await request(base + "/locations?" + query, {
        signal,
      });
      if (!signal?.aborted) setLocations(listed.locations || []);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .catch((error) => {
        if (!controller.signal.aborted)
          setMessage(error.message || "Unable to load Google selection.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
    // The adapters are stable module exports.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  async function run(action) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      if (isSelectionConflict(error)) {
        onScopeChange();
        setMessage(
          "The selection changed elsewhere. Review the current account and try again.",
        );
        try {
          await load();
        } catch (refreshError) {
          setMessage(
            refreshError.message || "Unable to refresh the account selection.",
          );
        }
      } else setMessage(error.message || "Google request failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h2 className="font-semibold">Google Business Profile account</h2>
      {state?.connected && (
        <p>Connected identity: {state.identityEmail || state.integrationId}</p>
      )}
      {state?.selectionStatus === "migration_required" && (
        <p>
          Multiple Google identities require an explicit migration before
          selecting an account.
        </p>
      )}
      {state?.selectionStatus === "revalidation_required" && (
        <p>
          Reconnect Google or select an accessible account to revalidate this
          connection.
        </p>
      )}
      {state &&
        state.selectionStatus !== "migration_required" &&
        (!state.connected ||
          state.selectionStatus === "revalidation_required") && (
          <a className="underline" href={connectUrl}>
            Connect Google
          </a>
        )}
      {!!accounts.length && (
        <div className="flex flex-wrap gap-3">
          <FormField id="google-account" label="GBP account">
            <CustomSelect
              id="google-account"
              value={choice}
              onChange={setChoice}
              disabled={busy}
              placeholder="Select an account"
              options={accounts.map((account) => ({
                value: account.name,
                label: account.accountName || account.name,
              }))}
            />
          </FormField>
          <CustomButton
            type="button"
            name="Save account"
            loading={busy}
            disabled={!choice}
            onClick={() =>
              run(async () => {
                await request(base + "/selection", {
                  method: "PUT",
                  body: selectionPayload(state, choice),
                });
                onScopeChange();
                await load();
                setMessage("Google account selection saved.");
              })
            }
          />
        </div>
      )}
      {state?.selectionStatus === "valid" && (
        <div>
          <p>Selected account: {state.providerAccountName}</p>
          <ul>
            {locations.map((location) => (
              <li key={location.name}>{location.title || location.name}</li>
            ))}
          </ul>
          {state.locationFirstDiscovery ? (
            <CustomButton
              type="button"
              name="Import locations from selected account"
              disabled={
                busy ||
                !locations.length ||
                choice !== state.providerAccountName
              }
              onClick={() =>
                run(async () => {
                  await request(base + "/locations/import", {
                    method: "POST",
                    body: {
                      accountName: state.providerAccountName,
                      integrationId: state.integrationId,
                      importAll: true,
                    },
                  });
                  onScopeChange();
                  setMessage(
                    "Location import completed. Check the location picker for available locations.",
                  );
                })
              }
            />
          ) : (
            <p>
              Selected-account import becomes available when the backend
              location-first discovery flag is enabled.
            </p>
          )}
        </div>
      )}
      {busy && <p role="status">Working…</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
