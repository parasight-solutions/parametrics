import PageHeader from "../../components/ui/PageHeader";
import GoogleAccountSelection from "../../components/integrations/GoogleAccountSelection";
import {
  googleConnectUrl,
  locationFirstRequest,
} from "../../services/locationFirst.service";
import { useLocation as useLocationScope } from "../../context/location/useLocation";

export default function Integrations() {
  const { refreshLocations } = useLocationScope();
  return (
    <div className="space-y-4">
      <PageHeader
        heading="Integrations"
        subHeading="Manage your Google Business Profile account"
      />
      <GoogleAccountSelection
        request={locationFirstRequest}
        connectUrl={googleConnectUrl}
        onScopeChange={refreshLocations}
      />
    </div>
  );
}
