import { useCallback, useEffect, useState } from "react";
import useApi from "../../hooks/useApi";

import { LocationContext } from "./useLocation";

import { integrationsEndpoints } from "../../services/integrations.service";
import { recurrenceEndpoints } from "../../services/recurrence.service";

import { useAuth } from "../auth/useAuth";

import { getActiveLocationId, setActiveLocationId } from "../../session";
import { isLocationTimezone } from "../../utils/locationTimezones";

export const LocationProvider = ({ children }) => {
  const { isAuthenticated, user } = useAuth();
  const { callApi } = useApi();

  const [locationScope, setLocationScope] = useState(null);
  const [disableLocationUpdate, setDisbledLocationUpdate] = useState(false);

  const [activeLocation, setActiveLocation] = useState(getActiveLocationId());
  const [revision, setRevision] = useState(0);
  const userId = user?.id;
  if (locationScope && (!isAuthenticated || locationScope.userId !== userId)) {
    setLocationScope(null);
  }
  const currentScope =
    isAuthenticated && locationScope?.userId === userId ? locationScope : null;
  const scopeLoaded = Boolean(currentScope?.locations);
  const scopeError = currentScope?.error || "";
  const [timezoneRevision, setTimezoneRevision] = useState(0);
  const [timezoneResult, setTimezoneResult] = useState(null);
  const selectedLocation = isAuthenticated && scopeLoaded ? activeLocation : "";
  const timezoneKey = JSON.stringify([
    userId,
    selectedLocation,
    revision,
    timezoneRevision,
  ]);
  const currentTimezone =
    timezoneResult?.key === timezoneKey ? timezoneResult : null;
  const refreshTimezone = useCallback(
    () => setTimezoneRevision((current) => current + 1),
    [],
  );

  const refreshLocations = () => {
    setLocationScope(null);
    setRevision((current) => current + 1);
  };

  const selectLocation = useCallback(
    (value) => {
      setActiveLocation(value);
      setActiveLocationId(value);
      refreshTimezone();
    },
    [refreshTimezone],
  );

  const handleLocationChange = (value) => {
    if (value && !currentScope?.locations?.some(({ id }) => id === value))
      return;
    selectLocation(value);
    if (value && currentScope?.selectionVersion) {
      void callApi(
        "rememberLocation",
        () =>
          integrationsEndpoints.rememberLocation({
            locationId: value,
            expectedVersion: currentScope.selectionVersion,
          }),
        { loading: false },
      );
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    const controller = new AbortController();

    callApi(
      "locationsLoading",
      () => integrationsEndpoints.getSelectedLocations(controller.signal),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (controller.signal.aborted) return;

          if (data.scope !== "selected")
            throw new Error(
              "Selected-account locations require the updated API.",
            );

          const rows = data.locations || [];
          const saved = data.lastLocationId || getActiveLocationId();
          const current = rows.some(({ id }) => id === saved)
            ? saved
            : rows[0]?.id || "";
          selectLocation(current);

          setLocationScope({
            userId,
            selectionVersion: data.selectionVersion,
            locations: rows.map((row) => ({
              ...row,
              value: row.id,
              label: row.title || row.id,
            })),
          });
        },
        onError: (error) => {
          if (controller.signal.aborted) return;

          setLocationScope({
            userId,
            error:
              error.message || "Unable to load selected account locations.",
          });
        },
      },
    );

    return () => controller.abort();
  }, [callApi, selectLocation, isAuthenticated, revision, userId]);

  useEffect(() => {
    if (!selectedLocation) return;

    const controller = new AbortController();
    const { signal } = controller;

    callApi(
      "locationTimezone",
      () =>
        recurrenceEndpoints.getProfile(
          { locationId: selectedLocation },
          signal,
        ),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (signal.aborted) return;

          setTimezoneResult({
            key: timezoneKey,
            profile: data.profile ?? null,
            timezone: isLocationTimezone(data.timezone) ? data.timezone : null,
            error: "",
          });
        },
        onError: (error) => {
          if (signal.aborted) return;

          setTimezoneResult({
            key: timezoneKey,
            error: error?.message || "Could not load the location timezone.",
          });
        },
      },
    );
    return () => controller.abort();
  }, [callApi, selectedLocation, timezoneKey]);

  return (
    <LocationContext.Provider
      value={{
        locations: currentScope?.locations ?? [],
        selectionVersion: currentScope?.selectionVersion,
        locationsLoading: !scopeLoaded && !scopeError,
        handleLocationChange,
        activeLocation: selectedLocation,
        timezone: currentTimezone?.timezone ?? null,
        locationProfile: currentTimezone?.profile ?? null,
        timezoneLoading: Boolean(selectedLocation && !currentTimezone),
        timezoneError: currentTimezone?.error || "",
        refreshTimezone,
        scopeLoaded,
        scopeError,
        refreshLocations,
        disableLocationUpdate,
        setDisbledLocationUpdate,
      }}
    >
      {children}
    </LocationContext.Provider>
  );
};
