import { useCallback, useEffect, useState } from "react";

import useApi from "./useApi";

import { commonEndpoints } from "../services/common.service";

const useStates = () => {
  const { loading, callApi } = useApi({});
  const [states, setStates] = useState([]);

  const fetchStates = useCallback(
    (params) => {
      const apiParams = { perPage: 100, ...params };

      callApi("statesLoading", () => commonEndpoints.getStates(apiParams), {
        onSuccess: ({ data }) => {
          setStates(data?.states);
        },
      });
    },
    [callApi],
  );

  useEffect(() => {
    fetchStates();
  }, [fetchStates]);

  return {
    statesLoading: loading?.statesLoading,
    states,
    fetchStates,
  };
};

export default useStates;
