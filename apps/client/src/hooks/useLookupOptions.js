import { useCallback, useLayoutEffect, useRef, useState } from "react";

const empty = [];

export function lookupParams(search = "", page = 1) {
  return { search: search.trim().slice(0, 100), page, perPage: 100 };
}

export function geographyOption(row) {
  return {
    ...row,
    value: row.id,
    label: row.iso2 ? `${row.name} (${row.iso2})` : row.name,
  };
}

const identity = (row) => row;

export default function useLookupOptions({
  resource,
  load,
  parentKey,
  parentId,
  scopeKey,
  map = identity,
}) {
  const enabled =
    !parentKey || (Number.isSafeInteger(parentId) && parentId > 0);
  const scope = parentKey ? parentId : (scopeKey ?? resource);
  const active = useRef(null);
  const [result, setResult] = useState(null);
  if (result && result.scope !== scope) setResult(null);
  const current = enabled && result?.scope === scope ? result : null;

  const fetchOptions = useCallback(
    (query = "", { retry = false } = {}) => {
      if (!enabled) return;
      const params = lookupParams(
        typeof query === "string" ? query : query?.search,
      );
      if (
        !retry &&
        active.current?.scope === scope &&
        active.current.search === params.search
      )
        return;
      active.current?.controller.abort();
      const controller = new AbortController();
      const { signal } = controller;
      active.current = { controller, scope, search: params.search };
      setResult({ scope, search: params.search, loading: true });

      return (async () => {
        try {
          const { data } = await load(
            { ...params, ...(parentKey && { [parentKey]: parentId }) },
            signal,
          );
          if (signal.aborted) return;
          const rows = data?.[resource];
          const options = Array.isArray(rows) ? rows.map(map) : empty;
          const labels = new Map();
          for (const { label } of options)
            labels.set(label, (labels.get(label) ?? 0) + 1);
          setResult({
            scope,
            search: params.search,
            options: options.map((option) =>
              option.id && labels.get(option.label) > 1
                ? { ...option, label: `${option.label} (ID ${option.id})` }
                : option,
            ),
          });
        } catch (error) {
          if (signal.aborted) return;
          setResult({
            scope,
            search: params.search,
            error: error?.message || `Unable to load ${resource}.`,
          });
        }
      })();
    },
    [enabled, load, map, parentId, parentKey, resource, scope],
  );

  useLayoutEffect(
    () => () => {
      active.current?.controller.abort();
      active.current = null;
    },
    [fetchOptions],
  );

  return {
    options: current?.options ?? empty,
    loading: Boolean(current?.loading),
    error: current?.error,
    search: current?.search ?? null,
    fetchOptions,
    retry: () => fetchOptions(current?.search ?? "", { retry: true }),
  };
}
