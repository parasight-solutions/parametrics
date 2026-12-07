import { useEffect, useState } from "react";
import useApi from "../../hooks/useApi";

import { LocationContext } from "./useLocation";

import { integrationsEndpoints } from "../../services/integrations.service";

import { useAuth } from "../auth/useAuth";

import { getActiveLocationId, setActiveLocationId } from "../../session";

export const LocationProvider = ({ children }) => {
  const { isAuthenticated } = useAuth();
  const { callApi } = useApi();

  const [locations, setLocations] = useState(null);
  const [disableLocationUpdate, setDisbledLocationUpdate] = useState(false);

  const [activeLocation, setActiveLocation] = useState(getActiveLocationId());
  const [revision, setRevision] = useState(0);
  const [scopeError, setScopeError] = useState("");
  const scopeLoaded = locations !== null;

  const refreshLocations = () => {
    setLocations(null);
    setScopeError("");
    setRevision((current) => current + 1);
  };

  const handleLocationChange = (value) => {
    setActiveLocation(value);
    setActiveLocationId(value);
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
          const saved = getActiveLocationId();
          const current = rows.some(({ id }) => id === saved) ? saved : "";

          handleLocationChange(saved ? current : rows[0]?.id || "");

          setLocations(
            rows.map((row) => ({
              ...row,
              value: row.id,
              label: row.title || row.id,
            })),
          );

          setScopeError("");
        },
        onError: (error) => {
          if (controller.signal.aborted) return;

          setScopeError(
            error.message || "Unable to load selected account locations.",
          );
        },
      },
    );

    return () => controller.abort();
  }, [callApi, isAuthenticated, revision]);

  return (
    <LocationContext.Provider
      value={{
        locations: locations ?? [],
        locationsLoading: !scopeLoaded && !scopeError,
        handleLocationChange,
        activeLocation: isAuthenticated && scopeLoaded ? activeLocation : "",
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
