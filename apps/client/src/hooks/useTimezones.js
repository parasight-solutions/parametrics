import { commonEndpoints } from "../services/common.service";
import useLookupOptions from "./useLookupOptions";

export default function useTimezones(locationId) {
  const {
    options: timezones,
    loading: timezonesLoading,
    error,
    fetchOptions: fetchTimezones,
  } = useLookupOptions("timezones", commonEndpoints.getTimezones, locationId);
  return { timezones, timezonesLoading, fetchTimezones, error };
}
