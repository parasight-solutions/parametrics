import { useCallback, useEffect, useState } from "react";

import useApi from "./useApi";

import { commonEndpoints } from "../services/common.service";

const useTimezones = () => {
  const { loading, callApi } = useApi({});
  const [timezones, setTimezones] = useState([]);

  const fetchTimezones = useCallback(
    (params) => {
      const apiParams = { perPage: 100, ...params };

      callApi(
        "timezonesLoading",
        () => commonEndpoints.getTimezones(apiParams),
        {
          onSuccess: ({ data }) => {
            setTimezones(data?.timezones);
          },
        },
      );
    },
    [callApi],
  );

  useEffect(() => {
    fetchTimezones();
  }, [fetchTimezones]);

  return {
    timezonesLoading: loading?.timezonesLoading,
    timezones,
    fetchTimezones,
  };
};

export default useTimezones;
