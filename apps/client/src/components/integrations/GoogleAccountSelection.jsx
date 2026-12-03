import { useEffect, useState } from "react";

import FormField from "../ui/FormField";
import CustomSelect from "../ui/CustomSelect";
import CustomButton from "../ui/CustomButton";

import {
  googleConnectUrl,
  googleSelectionEndpoints,
  locationEndpoints,
} from "../../services/locationFirst.service";
import {
  accountsForIdentity,
  isSelectionConflict,
  selectionPayload,
} from "../../services/locationSelection.js";

import useApi from "../../hooks/useApi";

export default function GoogleAccountSelection({ onScopeChange }) {
  const { loading, callApi } = useApi();

  const [state, setState] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [choice, setChoice] = useState("");
  const [locations, setLocations] = useState([]);
  const [initialLoadPending, setInitialLoadPending] = useState(true);
  const busy =
    initialLoadPending || loading.savingSelection || loading.importingLocations;
  const [message, setMessage] = useState("");

  const {
    connected,
    identityEmail,
    integrationId,
    selectionStatus,
    providerAccountName,
  } = state || {};

  const load = async (signal) => {
    const { data } = await googleSelectionEndpoints.getSelection(signal);

    if (signal?.aborted) return;
    
    setState(data);
    setChoice(data.providerAccountName || "");
    setLocations([]);
    setAccounts([]);
    if (!data.connected || data.selectionStatus === "migration_required")
      return;

    const { data: accessible } =
      await googleSelectionEndpoints.getAccounts(signal);
    if (signal?.aborted) return;
    setAccounts(
      accountsForIdentity(accessible.accounts || [], data.integrationId),
    );
    if (data.selectionStatus === "valid") {
      const { data: listed } = await locationEndpoints.getImportableLocations(
        {
          accountName: data.providerAccountName,
          integrationId: data.integrationId,
        },
        signal,
      );
      if (!signal?.aborted) setLocations(listed.locations || []);
    }
  };

  useEffect(() => {
    const controller = new AbortController();

    callApi("loadingSelection", () => load(controller.signal), {
      loading: false,
      onError: (error) => {
        if (!controller.signal.aborted)
          setMessage(error.message || "Unable to load Google selection.");
      },
      atLast: () => {
        if (!controller.signal.aborted) setInitialLoadPending(false);
      },
    });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callApi]);

  const importLocations = () => {
    setMessage("");

    return callApi(
      "importingLocations",
      () =>
        locationEndpoints.importLocations({
          accountName: providerAccountName,
          integrationId,
          importAll: true,
        }),
      {
        onSuccess: () => {
          onScopeChange();
          setMessage(
            "Location import completed. Check the location picker for available locations.",
          );
        },
        onError: (error) =>
          setMessage(error.message || "Google request failed."),
      },
    );
  };

  const saveAccount = () => {
    setMessage("");

    return callApi(
      "savingSelection",
      () =>
        googleSelectionEndpoints.saveSelection(selectionPayload(state, choice)),
      {
        onSuccess: async () => {
          onScopeChange();
          await load();
          setMessage("Google account selection saved.");
        },
        onError: async (error) => {
          if (isSelectionConflict(error)) {
            onScopeChange();
            setMessage(
              "The selection changed elsewhere. Review the current account and try again.",
            );
            try {
              await load();
            } catch (refreshError) {
              setMessage(
                refreshError.message ||
                  "Unable to refresh the account selection.",
              );
            }
          } else setMessage(error.message || "Google request failed.");
        },
      },
    );
  };

  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h2 className="font-semibold">Google Business Profile account</h2>

      {connected && <p>Connected identity: {identityEmail || integrationId}</p>}

      {selectionStatus === "migration_required" && (
        <p>
          Multiple Google identities require an explicit migration before
          selecting an account.
        </p>
      )}

      {selectionStatus === "revalidation_required" && (
        <p>
          Reconnect Google or select an accessible account to revalidate this
          connection.
        </p>
      )}

      {state &&
        selectionStatus !== "migration_required" &&
        (!state.connected || selectionStatus === "revalidation_required") && (
          <a className="underline" href={googleConnectUrl}>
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
            className="h-fit"
            loading={busy}
            disabled={!choice}
            onClick={saveAccount}
          />
        </div>
      )}

      {selectionStatus === "valid" && (
        <div>
          <p>Selected account: {providerAccountName}</p>

          <ul>
            {locations.map((location) => (
              <li key={location.name}>{location.title || location.name}</li>
            ))}
          </ul>

          <CustomButton
            type="button"
            name="Import locations from selected account"
            disabled={
              busy || !locations.length || choice !== providerAccountName
            }
            onClick={importLocations}
          />
        </div>
      )}

      {busy && <p role="status">Working…</p>}

      {message && <p role="status">{message}</p>}
    </section>
  );
}
