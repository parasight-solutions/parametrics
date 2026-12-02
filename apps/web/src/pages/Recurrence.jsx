import { useState } from "react";
import AppShell from "../components/AppShell";
import ActiveLocationPicker from "../components/ActiveLocationPicker";
import RecurrenceLab from "../components/RecurrenceLab";
import { getActiveLocationId } from "../session";
import { locationFirstUi } from "../lib/locationFirst";
import { api } from "../apiClient";
import { useLocationFirstCapability } from "../../../shared/useLocationFirstCapability";

export default function Recurrence({ onLogout }) {
  const [locationId, setLocationId] = useState(getActiveLocationId());
  const capability = useLocationFirstCapability(api, locationFirstUi, "locationFirstRecurrence");

  return (
    <AppShell
      title="Recurrence Lab"
      subtitle="Plan recurring Google Business Profile posts"
      onLogout={onLogout}
    >
      <div className="bg-white border rounded-xl p-5 space-y-4">
        <div>
          <div className="text-sm text-gray-600 mb-2">Active Location</div>
          <ActiveLocationPicker value={locationId} onChange={setLocationId} />
        </div>

        {locationFirstUi && !capability?.enabled ? <p role="status">
          {capability?.error || (capability ? "Location AI profiles and recurrence are pending backend rollout." : "Checking recurrence availability…")}
        </p> : <RecurrenceLab
          key={locationId}
          locationId={locationId}
          onLocationChange={setLocationId}
          showLocationPicker={!locationFirstUi}
          locationFirst={locationFirstUi}
          defaultOpen
        />}
      </div>
    </AppShell>
  );
}
