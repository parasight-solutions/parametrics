import { commonEndpoints } from "../services/common.service";
import useLookupOptions, { geographyOption } from "./useLookupOptions";

export default function useCities(stateId) {
  const {
    options: cities,
    loading: citiesLoading,
    fetchOptions: fetchCities,
    ...status
  } = useLookupOptions({
    resource: "cities",
    load: commonEndpoints.getCities,
    parentKey: "stateId",
    parentId: stateId,
    map: geographyOption,
  });
  return { cities, citiesLoading, fetchCities, ...status };
}
