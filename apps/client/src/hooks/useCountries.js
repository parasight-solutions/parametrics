import { useCallback, useEffect, useState } from "react";

import useApi from "./useApi";

import { commonEndpoints } from "../services/common.service";

const useCountries = () => {
  const { loading, callApi } = useApi({});
  const [countries, setCountires] = useState([]);

  const fetchCountries = useCallback(
    (params) => {
      const apiParams = { perPage: 100, ...params };

      callApi(
        "countiresLoading",
        () => commonEndpoints.getCountries(apiParams),
        {
          onSuccess: ({ data }) => {
            setCountires(data?.countries);
          },
        },
      );
    },
    [callApi],
  );

  useEffect(() => {
    fetchCountries();
  }, [fetchCountries]);

  return {
    countiresLoading: loading?.countiresLoading,
    countries,
    fetchCountries,
  };
};

export default useCountries;
