import { useCallback, useEffect, useState } from "react";

import Badge from "../../components/ui/Badge";
import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomSelect from "../../components/ui/CustomSelect";
import CustomButton from "../../components/ui/CustomButton";
import CustomCheckbox from "../../components/ui/CustomCheckbox";

import {
  googleConnectUrl,
  googleSelectionEndpoints,
} from "../../services/locationFirst.service";
import {
  isSelectionConflict,
  selectionPayload,
} from "../../services/locationSelection.js";

import useApi from "../../hooks/useApi";

import { useNotify } from "../../context/notification/useNotify.js";
import { useLocation as useLocationScope } from "../../context/location/useLocation";

const Integrations = () => {
  const { notify } = useNotify();
  const { refreshLocations } = useLocationScope();

  const { loading, callApi } = useApi();

  const [selectedAccount, setSelectedAccount] = useState("");

  const [connectedAccount, setConnectedAccount] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [preview, setPreview] = useState(null);
  const [selectedLocations, setSelectedLocations] = useState([]);
  const [initialLoadPending, setInitialLoadPending] = useState(true);
  const [message, setMessage] = useState("");
  const [needsReconnect, setNeedsReconnect] = useState(false);

  const busy = initialLoadPending || loading.savingConfiguration;

  const {
    connected,
    identityEmail,
    integrationId,
    selectionStatus,
    providerAccountName,
  } = connectedAccount || {};

  const accountPreview =
    preview?.accountName === selectedAccount &&
    preview.integrationId === integrationId
      ? preview
      : null;
  const locations = accountPreview?.locations || [];
  const previewPending = connected && !!selectedAccount && !accountPreview;

  const fetchConnectedAccount = useCallback(
    (signal) => {
      return callApi(
        "loadingAccount",
        () => googleSelectionEndpoints.getSelection(signal),
        {
          loading: false,
          onSuccess: ({ data }) => {
            if (signal?.aborted) return;
            setConnectedAccount(data);
            if (signal) setSelectedAccount(data.providerAccountName || "");
          },
          onError: (error) => {
            if (signal?.aborted) return;
            setMessage(error.message || "Unable to load Google selection.");
          },
          atLast: () => {
            if (!signal?.aborted) setInitialLoadPending(false);
          },
        },
      );
    },
    [callApi],
  );

  useEffect(() => {
    const controller = new AbortController();

    fetchConnectedAccount(controller.signal);

    return () => controller.abort();
  }, [fetchConnectedAccount]);

  useEffect(() => {
    if (!connected || !integrationId) return;

    const controller = new AbortController();

    callApi(
      "accountsLoading",
      () => googleSelectionEndpoints.getAccounts(controller.signal),
      {
        onSuccess: ({ data }) => {
          if (controller.signal.aborted) return;

          setAccounts(data.accounts || []);
        },
        onError: (error) => {
          if (controller.signal.aborted) return;

          setMessage(error.message || "Unable to load Google accounts.");
          setNeedsReconnect(error.errors?.[0]?.code === "reauth_required");
        },
      },
    );

    return () => controller.abort();
  }, [callApi, connected, integrationId]);

  useEffect(() => {
    if (!connected || !selectedAccount) return;

    const controller = new AbortController();

    callApi(
      "loadingLocations",
      () =>
        googleSelectionEndpoints.getAccountLocations(
          { accountName: selectedAccount },
          controller.signal,
        ),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (controller.signal.aborted) return;

          const rows = data.locations || [];

          setPreview({
            accountName: selectedAccount,
            integrationId,
            locations: rows,
          });
          setSelectedLocations(
            rows.filter(({ imported }) => imported).map(({ name }) => name),
          );
        },
        onError: (error) => {
          if (controller.signal.aborted) return;

          setNeedsReconnect(error.errors?.[0]?.code === "reauth_required");
          setPreview({
            accountName: selectedAccount,
            integrationId,
            error: error.message || "Unable to load Google locations.",
          });
        },
      },
    );
    return () => controller.abort();
  }, [callApi, connected, integrationId, selectedAccount]);

  const changeAccount = (accountName) => {
    if (accountName === selectedAccount) return;
    setSelectedAccount(accountName);
    setSelectedLocations([]);
    setPreview(null);
    setMessage("");
  };

  const toggleLocation = (name, checked) => {
    setSelectedLocations((current) =>
      checked ? [...current, name] : current.filter((value) => value !== name),
    );
  };

  const saveConfiguration = () => {
    if (busy || !accountPreview || !selectedLocations.length) return;
    setMessage("");

    return callApi(
      "savingConfiguration",
      () =>
        googleSelectionEndpoints.saveConfiguration({
          ...selectionPayload(connectedAccount, selectedAccount),
          locationNames: selectedLocations,
        }),
      {
        onSuccess: async ({ data, message: successMessage }) => {
          setConnectedAccount((current) => ({ ...current, ...data.selection }));
          setPreview({
            ...accountPreview,
            locations: locations.map((location) => ({
              ...location,
              imported:
                location.imported || selectedLocations.includes(location.name),
            })),
          });
          refreshLocations();
          await fetchConnectedAccount();
          notify.msgSuccess(successMessage || "Google configuration saved.");
        },
        onError: async (error) => {
          if (isSelectionConflict(error)) {
            await fetchConnectedAccount();
            notify.msgWarning(
              "The selection changed elsewhere. Review the current account and try again.",
            );
          } else {
            setNeedsReconnect(error.errors?.[0]?.code === "reauth_required");
            notify.msgError(error?.message || "Google request failed.");
          }
        },
      },
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        heading="Integrations"
        subHeading="Manage your Google Business Profile account"
      >
        {connectedAccount &&
          selectionStatus !== "migration_required" &&
          (!connected ||
            needsReconnect ||
            selectionStatus === "revalidation_required") && (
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

          {connected && (
            <div className="space-y-2">
              <FormField
                id="google-account"
                label="GBP account"
                colSpan="min-w-0 flex-1 sm:max-w-md"
              >
                <CustomSelect
                  id="google-account"
                  value={selectedAccount}
                  onChange={changeAccount}
                  disabled={busy}
                  loading={loading.accountsLoading}
                  placeholder="Select an account"
                  options={accounts.map((account) => ({
                    value: account.name,
                    label: account.accountName || account.name,
                  }))}
                />
              </FormField>

              {providerAccountName && (
                <p className="text-gray-600">
                  Saved account{" "}
                  {accounts.find(({ name }) => name === providerAccountName)
                    ?.accountName || providerAccountName}
                </p>
              )}

              {!loading.accountsLoading && !accounts.length && !message && (
                <p role="status" className="text-gray-600">
                  No Google Business Profile accounts found.
                </p>
              )}
            </div>
          )}

          {connected && selectedAccount && (
            <div className="flex flex-col gap-3 border-t border-gray-200 pt-5">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-medium text-gray-900">Locations</h3>

                {!!locations.length && (
                  <div className="flex flex-wrap items-center gap-3">
                    <CustomButton
                      type="button"
                      name={
                        selectedLocations.length === locations.length
                          ? "Deselect All"
                          : "Select All"
                      }
                      variant="white"
                      disabled={busy}
                      onClick={() =>
                        setSelectedLocations(
                          selectedLocations.length === locations.length
                            ? []
                            : locations.map(({ name }) => name),
                        )
                      }
                    />

                    <p role="status">
                      {selectedLocations.length} of {locations.length} selected
                    </p>
                  </div>
                )}
              </div>

              {previewPending && <p role="status">Loading locations…</p>}

              {accountPreview?.error && (
                <p role="alert">{accountPreview.error}</p>
              )}

              {accountPreview && !accountPreview.error && !locations.length && (
                <p role="status">
                  No locations are available for this account.
                </p>
              )}

              {!!locations.length && (
                <>
                  <p className="text-gray-600">
                    Unchecking an imported location keeps it in ParaMetrics.
                  </p>

                  <ul className="grid gap-2 sm:grid-cols-2">
                    {locations.map((location) => (
                      <li key={location.name}>
                        <label className="flex min-w-0 items-start gap-3 rounded-lg border border-gray-200 bg-gray-50 px-5 py-3 text-gray-700">
                          <div className="mt-1">
                            <CustomCheckbox
                              checked={selectedLocations.includes(
                                location.name,
                              )}
                              disabled={busy}
                              onChange={(event) =>
                                toggleLocation(
                                  location.name,
                                  event.target.checked,
                                )
                              }
                            />
                          </div>

                          <span className="min-w-0 flex-1 wrap-break-word">
                            <span className="block font-medium">
                              {location.title || location.name}
                            </span>

                            {location.address && (
                              <span className="mt-1 block text-gray-600">
                                {location.address}
                              </span>
                            )}
                          </span>

                          {location.imported && (
                            <Badge variant="green" text="Imported" />
                          )}
                        </label>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              <CustomButton
                type="button"
                name="Save Configuration"
                className="self-start"
                loading={loading.savingConfiguration}
                disabled={
                  busy || !locations.length || !selectedLocations.length
                }
                onClick={saveConfiguration}
              />
            </div>
          )}

          {initialLoadPending && (
            <p role="status">Loading Google connection…</p>
          )}

          {message && <p role="status">{message}</p>}
        </div>
      </section>
    </div>
  );
};

export default Integrations;
