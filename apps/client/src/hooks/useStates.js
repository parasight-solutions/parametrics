import { commonEndpoints } from "../services/common.service";
import useLookupOptions from "./useLookupOptions";

export default function useStates(countryId) {
  const {
    options: states,
    loading: statesLoading,
    error,
    fetchOptions: fetchStates,
  } = useLookupOptions(
    "states",
    commonEndpoints.getStates,
    countryId,
    "countryId",
  );
  return { states, statesLoading, fetchStates, error };
}
