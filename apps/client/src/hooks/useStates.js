import { commonEndpoints } from "../services/common.service";
import useLookupOptions, { geographyOption } from "./useLookupOptions";

export default function useStates(countryId) {
  const {
    options: states,
    loading: statesLoading,
    fetchOptions: fetchStates,
    ...status
  } = useLookupOptions({
    resource: "states",
    load: commonEndpoints.getStates,
    parentKey: "countryId",
    parentId: countryId,
    map: geographyOption,
  });
  return { states, statesLoading, fetchStates, ...status };
}
