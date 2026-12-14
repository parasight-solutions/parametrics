import { useCallback, useLayoutEffect, useRef, useState } from "react";

export default function useLookupOptions(resource, load, scope, parentKey) {
  const active = useRef(null);
  const [result, setResult] = useState(null);

  const fetchOptions = useCallback(
    async ({ search = "" } = {}) => {
      if (parentKey && (!Number.isSafeInteger(scope) || scope <= 0)) return;
      const query = search.trim().slice(0, 100);
      const previous = active.current;
      if (
        previous?.query === query &&
        !previous.signal.aborted &&
        !previous.failed
      )
        return;
      previous?.controller.abort();
      const controller = new AbortController();
      const { signal } = controller;
      const request = { query, controller, signal };
      active.current = request;
      setResult({ scope, signal, loading: true });
      try {
        const { data } = await load(
          {
            page: 1,
            perPage: 100,
            search: query,
            ...(parentKey && { [parentKey]: scope }),
          },
          signal,
        );
        if (signal.aborted) return;
        const rows = Array.isArray(data?.[resource]) ? data[resource] : [];
        const options =
          resource === "timezones"
            ? rows
            : rows.map(({ id, name }) => ({ value: id, label: name }));
        setResult({ scope, signal, options });
      } catch (error) {
        if (signal.aborted) return;
        request.failed = true;
        setResult({
          scope,
          signal,
          error: error?.message || `Unable to load ${resource}`,
        });
      }
    },
    [load, parentKey, resource, scope],
  );

  useLayoutEffect(
    () => () => {
      active.current?.controller.abort();
      active.current = null;
    },
    [fetchOptions],
  );

  const current =
    result && result.scope === scope && !result.signal.aborted ? result : null;
  return {
    options: current?.options ?? [],
    loading: Boolean(current?.loading),
    error: current?.error,
    fetchOptions,
  };
}
