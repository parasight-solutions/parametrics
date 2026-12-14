import { commonEndpoints } from "../services/common.service";
import useLookupOptions, { geographyOption } from "./useLookupOptions";

export default function useCountries() {
  const {
    options: countries,
    loading: countriesLoading,
    fetchOptions: fetchCountries,
    ...status
  } = useLookupOptions({
    resource: "countries",
    load: commonEndpoints.getCountries,
    map: geographyOption,
  });
  return { countries, countriesLoading, fetchCountries, ...status };
}
