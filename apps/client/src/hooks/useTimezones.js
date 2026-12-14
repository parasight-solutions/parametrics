import { commonEndpoints } from "../services/common.service";
import useLookupOptions from "./useLookupOptions";

export default function useTimezones(scopeKey) {
  const {
    options: timezones,
    loading: timezonesLoading,
    fetchOptions: fetchTimezones,
    ...status
  } = useLookupOptions({
    resource: "timezones",
    load: commonEndpoints.getTimezones,
    scopeKey,
  });
  return { timezones, timezonesLoading, fetchTimezones, ...status };
}
