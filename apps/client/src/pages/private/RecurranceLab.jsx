import PageHeader from "../../components/ui/PageHeader";
import RecurrenceLab from "../../../../web/src/components/RecurrenceLab";
import { useLocation as useLocationScope } from "../../context/location/useLocation";
import { locationFirstRequest, locationFirstUi } from "../../services/locationFirst.service";
import { useLocationFirstCapability } from "../../../../shared/useLocationFirstCapability";

async function recurrenceRequest(path, options = {}) {
  const result = await locationFirstRequest(path.replace(/^\/api\/v1/, ""), {
    ...options, body: options.body ? JSON.parse(options.body) : undefined,
  });
  return result.data;
}

const RecurranceLab = () => {
  const { activeLocation } = useLocationScope();
  const capability = useLocationFirstCapability(locationFirstRequest, locationFirstUi, "locationFirstRecurrence");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        heading="Recurrence Lab"
        subHeading="Plan recurring Google Business Profile posts"
      />
      {locationFirstUi && (capability?.enabled && activeLocation
        ? <RecurrenceLab key={activeLocation} locationId={activeLocation} request={recurrenceRequest}
            locationFirst showLocationPicker={false} defaultOpen />
        : <p role="status">{capability?.error || (capability?.enabled
          ? "Select a location to manage recurrence." : capability
            ? "Location AI profiles and recurrence are pending backend rollout." : "Checking recurrence availability…")}</p>)}
    </div>
  );
};

export default RecurranceLab;
