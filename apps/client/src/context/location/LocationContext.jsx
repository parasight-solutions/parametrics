import { useEffect, useState } from "react";

import { LocationContext } from "./useLocation";

import { getActiveLocationId, setActiveLocationId } from "../../session";
import { useAuth } from "../auth/useAuth";
import {
  locationFirstRequest,
} from "../../services/locationFirst.service";

export const LocationProvider = ({ children }) => {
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

  const handleLocationChange = (value) => {
    setActiveLocation(value);
    setActiveLocationId(value);
  };

  useEffect(() => {
    if (!isAuthenticated) return;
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
  }, [isAuthenticated, revision]);

  return (
    <LocationContext.Provider
      value={{
        locations: scopeLoaded ? locations : [],
        locationsLoading: !scopeLoaded && !scopeError,
        handleLocationChange,
        activeLocation:
          isAuthenticated && (scopeLoaded)
            ? activeLocation
            : "",
        scopeLoaded: scopeLoaded,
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
