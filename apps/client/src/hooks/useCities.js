import { useCallback, useEffect, useState } from "react";

import useApi from "./useApi";

import { commonEndpoints } from "../services/common.service";

const useCities = () => {
  const { loading, callApi } = useApi({});
  const [cities, setCities] = useState([]);

  const fetchCities = useCallback(
    (params) => {
      const apiParams = { perPage: 100, ...params };

      callApi("citiesLoading", () => commonEndpoints.getCities(apiParams), {
        onSuccess: ({ data }) => {
          setCities(data?.cities);
        },
      });
    },
    [callApi],
  );

  useEffect(() => {
    fetchCities();
  }, [fetchCities]);

  return {
    citiesLoading: loading?.citiesLoading,
    cities,
    fetchCities,
  };
};

export default useCities;
