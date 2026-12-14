import { commonEndpoints } from "../services/common.service";
import useLookupOptions from "./useLookupOptions";

export default function useCities(stateId) {
  const {
    options: cities,
    loading: citiesLoading,
    error,
    fetchOptions: fetchCities,
  } = useLookupOptions("cities", commonEndpoints.getCities, stateId, "stateId");
  return { cities, citiesLoading, fetchCities, error };
}
