import { useCallback, useState } from "react";

const useApi = (defaults) => {
  const [loading, setLoading] = useState(defaults || {});
  const [apiError, setApiError] = useState({});

  const setLoadingKey = useCallback((key, boolean) => {
    setLoading((prev) => ({ ...prev, [key]: boolean }));
  }, []);

  const setError = useCallback((key, error) => {
    setApiError((prev) => ({ ...prev, [key]: error }));
  }, []);

  const callApi = useCallback(
    async (
      keyName,
      api,
      { loading = true, log = true, onSuccess, onError, atLast } = {},
    ) => {
      if (loading) {
        setLoadingKey(keyName, true);
      }

      try {
        const res = await api();

        if (log) console.log("Response: ", res);
        await onSuccess?.(res);
        setError(keyName, null);
        return res;
      } catch (error) {
        if (log) console.error("Error: ", error);
        await onError?.(error);
        setError(keyName, error);
        return error;
      } finally {
        setLoadingKey(keyName, false);
        await atLast?.();
      }
    },
    [setLoadingKey, setError],
  );

  return { loading, callApi, apiError };
};

export default useApi;
