import { useCallback, useEffect, useState } from "react";

import { MapPin } from "lucide-react";

import Badge from "../../components/ui/Badge";
import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomSelect from "../../components/ui/CustomSelect";
import CustomButton from "../../components/ui/CustomButton";

import {
  googleConnectUrl,
  googleSelectionEndpoints,
  locationEndpoints,
} from "../../services/locationFirst.service";
import { isSelectionConflict } from "../../services/locationSelection.js";

import useApi from "../../hooks/useApi";

import { useNotify } from "../../context/notification/useNotify.js";
import { useLocation as useLocationScope } from "../../context/location/useLocation";

export default function Integrations() {
  const { notify } = useNotify();
  const { refreshLocations } = useLocationScope();

  const { loading, callApi } = useApi();

  const [selectedAccount, setSelectedAccount] = useState("");

  const [connectedAccount, setConnectedAccount] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [importableLocations, setImportableLocations] = useState([]);
  const [initialLoadPending, setInitialLoadPending] = useState(true);
  const [message, setMessage] = useState("");

  const busy =
    initialLoadPending || loading.savingSelection || loading.importingLocations;

  const {
    connected,
    identityEmail,
    integrationId,
    selectionStatus,
    providerAccountName,
    version,
  } = connectedAccount || {};

  const fetchConnectedAccount = useCallback(async () => {
    await callApi("loadingAccount", googleSelectionEndpoints.getSelection, {
      loading: false,
      onSuccess: ({ data }) => {
        setConnectedAccount(data);
        setSelectedAccount(data.providerAccountName || "");
      },
      onError: (error) => {
        setMessage(error.message || "Unable to load Google selection.");
      },
      atLast: () => {
        setInitialLoadPending(false);
      },
    });
  }, [callApi]);

  const fetchAccounts = useCallback(() => {
    callApi("accountsLoading", googleSelectionEndpoints.getAccounts, {
      onSuccess: ({ data }) => {
        setAccounts(data.accounts || []);
      },
      onError: (error) => {
        setMessage(error.message || "Unable to load Google accounts.");
      },
    });
  }, [callApi]);

  const fetchImportableLocations = useCallback(() => {
    if (selectionStatus !== "valid") return;

    callApi(
      "locationsLoading",
      () =>
        locationEndpoints.getImportableLocations({
          accountName: providerAccountName,
          integrationId: integrationId,
        }),
      {
        onSuccess: ({ data }) => {
          setImportableLocations(data.locations || []);
        },
        onError: (error) => {
          setMessage(error.message || "Unable to load Google accounts.");
        },
      },
    );
  }, [callApi, selectionStatus, providerAccountName, integrationId]);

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
        onSuccess: ({ data }) => {
          refreshLocations();
          notify.msgSuccess(
            data?.message ||
              "Location import completed. Check the location picker for available locations.",
          );
        },
        onError: (error) => {
          notify.msgError(error?.message || "Google request failed.");
        },
      },
    );
  };

  const saveAccount = () => {
    setMessage("");

    return callApi(
      "savingSelection",
      () =>
        googleSelectionEndpoints.saveSelection({
          providerAccountName: selectedAccount,
          integrationId,
          ...(version == null ? {} : { expectedVersion: version }),
        }),
      {
        onSuccess: async ({ data }) => {
          refreshLocations();
          await fetchConnectedAccount();
          notify.msgSuccess(data?.message || "Google account selection saved.");
        },
        onError: async (error) => {
          if (isSelectionConflict(error)) {
            refreshLocations();
            await fetchConnectedAccount();
            notify.msgWarning(
              "The selection changed elsewhere. Review the current account and try again.",
            );
          } else {
            notify.msgError(error?.message || "Google request failed.");
          }
        },
      },
    );
  };

  useEffect(() => {
    fetchImportableLocations();
  }, [fetchImportableLocations]);

  useEffect(() => {
    fetchAccounts();
    fetchConnectedAccount();
  }, [fetchAccounts, fetchConnectedAccount]);

  return (
    <div className="space-y-4">
      <PageHeader
        heading="Integrations"
        subHeading="Manage your Google Business Profile account"
      >
        {connectedAccount &&
          selectionStatus !== "migration_required" &&
          (!connected || selectionStatus === "revalidation_required") && (
            <CustomButton
              type="button"
              name="Connect Google"
              variant="purple_white"
              className="self-start"
              onClick={() => {
                window.location.href = googleConnectUrl;
              }}
            />
          )}
      </PageHeader>

      <section className="rounded-xl border border-gray-300 bg-white p-4 text-sm sm:p-6">
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h2 className="text-base font-semibold text-gray-900">
                Google Business Profile account
              </h2>

              {connected && (
                <p className="break-all text-gray-600">
                  {identityEmail || integrationId}
                </p>
              )}
            </div>

            {connected && <Badge variant="green" text="Connected" />}
          </div>

          {selectionStatus === "migration_required" && (
            <p
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900"
            >
              Multiple Google identities require an explicit migration before
              selecting an account.
            </p>
          )}

          {selectionStatus === "revalidation_required" && (
            <p
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900"
            >
              Reconnect Google or select an accessible account to revalidate
              this connection.
            </p>
          )}

          {!!accounts.length && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <FormField
                id="google-account"
                label="GBP account"
                colSpan="min-w-0 flex-1 sm:max-w-md"
              >
                <CustomSelect
                  id="google-account"
                  value={selectedAccount}
                  onChange={setSelectedAccount}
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
                className="self-start sm:self-end"
                loading={loading.savingSelection}
                disabled={busy || !selectedAccount}
                onClick={saveAccount}
              />
            </div>
          )}

          {selectionStatus === "valid" && (
            <div className="flex flex-col gap-3 border-t border-gray-200 pt-5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium text-gray-900">Selected account</h3>
                <Badge variant="purple" text={providerAccountName} />
              </div>

              {importableLocations.length > 0 && (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {importableLocations.map((location) => (
                    <li
                      key={location.name}
                      className="flex min-w-0 items-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-gray-700"
                    >
                      <MapPin
                        size={16}
                        className="shrink-0 text-[#7851A9]"
                        aria-hidden="true"
                      />
                      <span className="wrap-break-word">
                        {location.title || location.name}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              <CustomButton
                type="button"
                name="Import locations from selected account"
                variant="purple_white"
                className="self-start"
                icon={MapPin}
                loading={loading.importingLocations}
                disabled={
                  busy ||
                  !importableLocations.length ||
                  selectedAccount !== providerAccountName
                }
                onClick={importLocations}
              />
            </div>
          )}

          {busy && <p role="status">Working…</p>}

          {message && <p role="status">{message}</p>}
        </div>
      </section>
    </div>
  );
}
