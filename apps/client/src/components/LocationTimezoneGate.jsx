import { Link } from "react-router-dom";
import { useLocation } from "../context/location/useLocation";

export default function LocationTimezoneGate({ children }) {
  const { activeLocation, timezone, timezoneLoading, timezoneError } = useLocation();
  if (!activeLocation) return <p>Select a location to continue.</p>;
  if (timezoneLoading) return <p role="status">Loading location timezone…</p>;
  if (timezoneError) return <p role="alert">{timezoneError}</p>;
  if (!timezone) return (
    <p role="status">
      Set the location timezone in <Link className="text-[#7851A9] underline" to="/ai-profile">AI Profile</Link> to continue.
    </p>
  );
  return children(timezone, activeLocation);
}
