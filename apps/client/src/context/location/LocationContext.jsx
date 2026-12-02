import { useCallback, useEffect, useState } from "react";

import useApi from "../../hooks/useApi";

import { LocationContext } from "./useLocation";

import { commonEndpoints } from "../../services/common.service";

import { getActiveLocationId, setActiveLocationId } from "../../session";
import { useAuth } from "../auth/useAuth";
import {
  locationFirstRequest,
  locationFirstUi,
} from "../../services/locationFirst.service";

export const LocationProvider = ({ children }) => {
  const { loading, callApi } = useApi({ locationsLoading: true });
  const [locations, setLocations] = useState([]);
  const [disableLocationUpdate, setDisbledLocationUpdate] = useState(false);

  const [activeLocation, setActiveLocation] = useState(getActiveLocationId());
  const { isAuthenticated } = useAuth();
  const [revision, setRevision] = useState(0);
  const [scopeLoaded, setScopeLoaded] = useState(false);
  const [scopeError, setScopeError] = useState("");

  const refreshLocations = () => {
    setScopeLoaded(false);
    setRevision((current) => current + 1);
  };

  const fetchLocations = useCallback(() => {
    callApi("locationsLoading", commonEndpoints.getLocations, {
      onSuccess: ({ data }) => {
        const formatted = data?.locations?.map((location) => ({
          value: location?.id,
          label: location?.title,
          ...location,
        }));

        setLocations(formatted);
      },
    });
  }, [callApi]);

  const handleLocationChange = (value) => {
    setActiveLocation(value);
    setActiveLocationId(value);
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    if (!locationFirstUi) {
      fetchLocations();
      return;
    }
    const controller = new AbortController();
    locationFirstRequest("/locations?scope=selected", {
      signal: controller.signal,
    })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (data.scope !== "selected")
          throw new Error(
            "Selected-account locations require the updated API.",
          );
        const rows = data.locations || [];
        const saved = getActiveLocationId();
        const current = rows.some(({ id }) => id === saved) ? saved : "";
        setActiveLocation(current);
        setActiveLocationId(current);
        setLocations(
          rows.map((row) => ({
            ...row,
            value: row.id,
            label: row.title || row.id,
          })),
        );
        setScopeError("");
        setScopeLoaded(true);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setScopeError(
            error.message || "Unable to load selected account locations.",
          );
      });
    return () => controller.abort();
  }, [fetchLocations, isAuthenticated, revision]);

  return (
    <LocationContext.Provider
      value={{
        locations: !locationFirstUi || scopeLoaded ? locations : [],
        locationsLoading: locationFirstUi
          ? !scopeLoaded && !scopeError
          : loading?.locationsLoading,
        handleLocationChange,
        activeLocation:
          isAuthenticated && (!locationFirstUi || scopeLoaded)
            ? activeLocation
            : "",
        scopeLoaded: !locationFirstUi || scopeLoaded,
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
