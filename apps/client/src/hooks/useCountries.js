import { commonEndpoints } from "../services/common.service";
import useLookupOptions from "./useLookupOptions";

export default function useCountries() {
  const {
    options: countries,
    loading: countriesLoading,
    error,
    fetchOptions: fetchCountries,
  } = useLookupOptions("countries", commonEndpoints.getCountries);
  return { countries, countriesLoading, fetchCountries, error };
}
