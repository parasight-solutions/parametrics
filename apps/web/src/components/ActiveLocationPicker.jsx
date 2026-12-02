// apps/web/src/components/ActiveLocationPicker.jsx
import { useEffect, useState } from "react";
import { api } from "../apiClient";
import { locationFirstUi } from "../lib/locationFirst";
import {
  setActiveLocationId,
} from "../session";

export default function ActiveLocationPicker({ value, onChange }) {
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const r = await api(locationFirstUi ? "/locations?scope=selected" : "/locations");
        if (locationFirstUi && r.data?.scope !== "selected") return;
        setLocations(r.data?.locations || []);
        setLoaded(true);
      } catch {
        setLoaded(false);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (loading || !loaded || !value) return;
    const selected = locations.find((l) => String(l.id) === String(value));
    if (selected) {
      onChange?.(value, selected);
      return;
    }

    setActiveLocationId("");
    onChange?.("", null);
  }, [loaded, loading, locations, onChange, value]);

  function set(v) {
    const selected = locations.find((l) => String(l.id) === String(v)) || null;
    setActiveLocationId(v);
    onChange?.(v || "", selected);
    if (locationFirstUi) window.dispatchEvent(new Event("pm:location-scope-changed"));
  }

  return (
    <select
      className="w-full border rounded-lg px-3 py-2 bg-white"
      value={value || ""}
      onChange={(e) => set(e.target.value)}
      disabled={loading}
    >
      <option value="">{loading ? "Loading locations..." : "-- choose location --"}</option>
      {locations.map((l) => (
        <option key={l.id} value={l.id}>
          {l.title || l.id}
        </option>
      ))}
    </select>
  );
}
