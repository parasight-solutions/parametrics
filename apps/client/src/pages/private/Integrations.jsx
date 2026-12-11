import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import Badge from "../../components/ui/Badge";
import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomSelect from "../../components/ui/CustomSelect";
import CustomButton from "../../components/ui/CustomButton";
import CustomCheckbox from "../../components/ui/CustomCheckbox";

import {
  googleConnectUrl,
  integrationsEndpoints,
} from "../../services/integrations.service.js";

import useApi from "../../hooks/useApi";

import { useNotify } from "../../context/notification/useNotify.js";
import { useLocation as useLocationScope } from "../../context/location/useLocation";

import {
  isSelectionConflict,
  selectionPayload,
} from "../../services/locationSelection.js";

const Integrations = () => {
  const { notify } = useNotify();
  const [searchParams] = useSearchParams();
  const { refreshLocations } = useLocationScope();

  const { loading, callApi } = useApi();

  const [selectedAccount, setSelectedAccount] = useState("");

  const [connectedAccount, setConnectedAccount] = useState(null);
  const [connections, setConnections] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [preview, setPreview] = useState(null);
  const [selectedLocations, setSelectedLocations] = useState([]);
  const [initialLoadPending, setInitialLoadPending] = useState(true);
  const [message, setMessage] = useState("");
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [disconnectError, setDisconnectError] = useState("");
  const [disconnectTarget, setDisconnectTarget] = useState(null);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const disconnectDialog = useRef(null);
  const disconnectInFlight = useRef(false);

  const busy =
    initialLoadPending ||
    loading.savingConfiguration ||
    loading.disconnecting ||
    loading.switchingIdentity;

  const {
    connected,
    identityEmail,
    integrationId,
    selectionStatus,
    providerAccountName,
    version,
  } = connectedAccount || {};

  const accountPreview =
    preview?.accountName === selectedAccount &&
    preview.integrationId === integrationId
      ? preview
      : null;
  const locations = accountPreview?.locations || [];
  const availableLocations = locations.filter(
    ({ bindingConflict }) => !bindingConflict,
  );
  const previewPending = connected && !!selectedAccount && !accountPreview;

  const fetchConnectedAccount = useCallback(
    (signal, resetAccount = Boolean(signal)) => {
      return callApi(
        "loadingAccount",
        async () => {
          const [selection, identities] = await Promise.all([
            integrationsEndpoints.getSelection(signal),
            integrationsEndpoints.getConnections(signal),
          ]);
          return {
            data: selection.data,
            connections: identities.data.connections,
          };
        },
        {
          loading: false,
          onSuccess: ({ data, connections }) => {
            if (signal?.aborted) return;

            setConnectedAccount(data);
            setConnections(connections);
            if (resetAccount || !data.connected)
              setSelectedAccount(data.providerAccountName || "");
            setRecoveryMessage(
              data.recovery?.pending
                ? "Verified locations are available. Background recovery is pending."
                : data.recovery
                  ? `Background recovery finished. ${data.recovery.resumed} eligible posts released and ${data.recovery.missed} missed or unscheduled posts need attention.`
                  : "",
            );
          },
          onError: (error) => {
            if (signal?.aborted) return;

            setMessage(error.message || "Unable to load Google selection.");
          },
          atLast: () => {
            if (signal?.aborted) return;

            setInitialLoadPending(false);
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
      () => integrationsEndpoints.getAccounts(controller.signal, integrationId),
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
        integrationsEndpoints.getAccountLocations(
          { accountName: selectedAccount, integrationId },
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
            rows
              .filter(
                ({ selected, imported, bindingConflict }) =>
                  !bindingConflict && (selected ?? imported),
              )
              .map(({ name }) => name),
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

  const switchIdentity = (identityId) => {
    if (busy || (identityId === integrationId && connected)) return;
    setMessage("");
    return callApi(
      "switchingIdentity",
      () =>
        integrationsEndpoints.switchIdentity({
          integrationId: identityId,
          expectedVersion: version,
        }),
      {
        onSuccess: ({ data }) => {
          setConnectedAccount(data);
          setSelectedAccount(data.providerAccountName || "");
          setAccounts([]);
          setPreview(null);
          setSelectedLocations([]);
          setNeedsReconnect(false);
          setRecoveryMessage("");
          refreshLocations();
        },
        onError: async (error) => {
          if (isSelectionConflict(error)) {
            refreshLocations();
            await fetchConnectedAccount(undefined, true);
          }
          notify.msgError(
            error?.message || "Unable to switch Google identities.",
          );
        },
      },
    );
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
        integrationsEndpoints.saveConfiguration({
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
          setConnections((current) =>
            current.map((connection) =>
              connection.id === integrationId
                ? {
                    ...connection,
                    savedAccountCount:
                      data.savedAccountCount ?? connection.savedAccountCount,
                  }
                : connection,
            ),
          );
          if (data.recoveryPending)
            setRecoveryMessage(
              `${data.locationsRestored ?? "Previously imported"} verified locations restored. Background recovery is pending.`,
            );
          notify.msgSuccess(successMessage || "Google configuration saved.");
        },
        onError: async (error) => {
          if (isSelectionConflict(error)) {
            refreshLocations();
            await fetchConnectedAccount(undefined, true);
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

  const closeDisconnect = () => {
    if (!disconnectInFlight.current) disconnectDialog.current?.close();
  };

  const disconnect = () => {
    if (busy || disconnectInFlight.current || !disconnectTarget) return;
    disconnectInFlight.current = true;
    setDisconnectError("");
    return callApi(
      "disconnecting",
      () =>
        integrationsEndpoints.disconnectGoogle({
          integrationId: disconnectTarget.id,
          expectedVersion: version,
        }),
      {
        onSuccess: async ({ message: successMessage }) => {
          disconnectDialog.current?.close();
          if (disconnectTarget.id === integrationId) {
            setConnectedAccount(null);
            setSelectedAccount("");
            setSelectedLocations([]);
            setAccounts([]);
            setPreview(null);
            setNeedsReconnect(false);
            setRecoveryMessage("");
            setMessage("");
          }
          refreshLocations();
          await fetchConnectedAccount(undefined, true);
          notify.msgSuccess(
            successMessage || "Google Business Profile disconnected.",
          );
        },
        onError: async (error) => {
          if (error?.statusCode === 409) {
            disconnectDialog.current?.close();
            await Promise.all([
              refreshLocations(),
              fetchConnectedAccount(undefined, true),
            ]);
            notify.msgWarning(
              error.message ||
                "The Google selection changed. Review it and try again.",
            );
          } else {
            setDisconnectError(
              error?.message || "Unable to disconnect Google.",
            );
          }
        },
        atLast: () => {
          disconnectInFlight.current = false;
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        heading="Integrations"
        subHeading="Manage connected Google identities and their Business Profile accounts"
      >
        {connectedAccount && (
          <CustomButton
            type="button"
            name={
              connections.length
                ? "Connect another Google identity"
                : "Connect Google"
            }
            variant="purple_white"
            className="self-start"
            onClick={() => {
              window.location.href = googleConnectUrl;
            }}
          />
        )}
      </PageHeader>

      {searchParams.get("google") === "fail" && (
        <p role="alert" className="text-sm text-red-700">
          {searchParams.get("reason") === "identity_mismatch"
            ? "Use the same Google identity to reconnect."
            : searchParams.get("reason") === "selection_changed"
              ? "The active Google workspace changed. Start the connection again."
              : searchParams.get("reason") === "legacy_index_requires_review"
                ? "A legacy database index needs support review before you can connect another identity."
                : searchParams.get("reason") === "offline_access_required"
                  ? "Google did not grant offline access. Reconnect and approve access so scheduled work can run."
                  : "Google connection failed. Try connecting again."}
        </p>
      )}

      {!!connections.length && (
        <section className="space-y-3 rounded-xl border border-gray-300 p-5 text-sm">
          <h2 className="text-base font-semibold">Google identities</h2>
          {connections.map((identity) => {
            const active = identity.id === integrationId;
            const reauth =
              identity.status !== "connected" || (active && needsReconnect);
            return (
              <div
                key={identity.id}
                className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-3"
              >
                <div className="min-w-0">
                  <p className="break-all font-medium">
                    {identity.email || identity.id}
                  </p>

                  <p className="text-gray-600">
                    {identity.savedAccountCount} saved GBP{" "}
                    {identity.savedAccountCount === 1 ? "account" : "accounts"}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {active && <Badge variant="purple" text="Active identity" />}
                  <Badge
                    variant={reauth ? "yellow" : "green"}
                    text={
                      identity.status === "disconnected"
                        ? "Disconnected"
                        : reauth
                          ? "Reconnect required"
                          : "Connected"
                    }
                  />
                  {reauth ? (
                    <CustomButton
                      type="button"
                      name="Reconnect"
                      variant="white"
                      disabled={busy}
                      onClick={() => {
                        window.location.href = `${googleConnectUrl}?integrationId=${encodeURIComponent(identity.id)}`;
                      }}
                    />
                  ) : (
                    !active && (
                      <CustomButton
                        type="button"
                        name="Use identity"
                        variant="white"
                        disabled={busy}
                        onClick={() => switchIdentity(identity.id)}
                      />
                    )
                  )}
                  {identity.status !== "disconnected" && (
                    <CustomButton
                      type="button"
                      name="Disconnect Google"
                      variant="red_white"
                      disabled={busy}
                      onClick={() => {
                        setDisconnectTarget(identity);
                        setDisconnectError("");
                        disconnectDialog.current?.showModal();
                      }}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      <section className="p-5 rounded-xl border border-gray-300 bg-white text-sm">
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h2 className="text-base font-semibold text-gray-900">
                Google Business Profile account
              </h2>

              {connected && (
                <p className="break-all text-gray-600">
                  {identityEmail ||
                    connections.find(({ id }) => id === integrationId)?.email ||
                    integrationId}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {connected && <Badge variant="green" text="Connected" />}
            </div>
          </div>

          {recoveryMessage && <p role="status">{recoveryMessage}</p>}

          {selectionStatus === "migration_required" && (
            <p
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900"
            >
              Choose the Google identity you want to use.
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
                        selectedLocations.length === availableLocations.length
                          ? "Deselect All"
                          : "Select All"
                      }
                      variant="white"
                      disabled={busy || !availableLocations.length}
                      onClick={() =>
                        setSelectedLocations(
                          selectedLocations.length === availableLocations.length
                            ? []
                            : availableLocations.map(({ name }) => name),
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
                              disabled={busy || location.bindingConflict}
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
                          {location.bindingConflict && (
                            <Badge variant="yellow" text="Already bound" />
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

      <dialog
        ref={disconnectDialog}
        aria-labelledby="disconnect-google-title"
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-gray-300 p-5 backdrop:bg-black/40 sm:p-6"
        onCancel={(event) => {
          if (disconnectInFlight.current) event.preventDefault();
        }}
      >
        <h2 id="disconnect-google-title" className="text-lg font-semibold">
          Disconnect {disconnectTarget?.email || "Google identity"}?
        </h2>
        <p className="mt-2 text-sm text-gray-700">
          All Business Profile accounts and locations linked through this
          identity will stop syncing and publishing automatically. Your history
          will stay in ParaMetrics. Reconnect this identity and verify its
          locations to resume eligible work. Missed posts will need to be
          rescheduled.
        </p>
        {disconnectError && (
          <p className="mt-3 text-sm text-red-700" role="alert">
            {disconnectError}
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <CustomButton
            type="button"
            name="Cancel"
            variant="white"
            disabled={loading.disconnecting}
            onClick={closeDisconnect}
          />
          <CustomButton
            type="button"
            name="Disconnect Google"
            variant="red"
            loading={loading.disconnecting}
            onClick={disconnect}
          />
        </div>
      </dialog>
    </div>
  );
};

export default Integrations;
