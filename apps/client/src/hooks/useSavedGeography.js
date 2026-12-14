import { useEffect, useState } from "react";
import { geographyOption, lookupParams } from "./useLookupOptions";

export function geographyName(value) {
  return typeof value === "string" ? value : (value?.name ?? "");
}

export async function resolveSavedGeography(
  load,
  resource,
  name,
  parent,
  signal,
) {
  let match = null;
  let totalPages = 1;
  for (let page = 1; page <= totalPages; page++) {
    signal.throwIfAborted();
    const { data } = await load(
      { ...lookupParams(name, page), ...parent },
      signal,
    );
    signal.throwIfAborted();
    const rows = data?.[resource];
    totalPages = data?.pagination?.totalPages;
    if (
      !Array.isArray(rows) ||
      !Number.isSafeInteger(totalPages) ||
      totalPages < 0
    ) {
      throw new Error("Unable to verify the saved location.");
    }
    for (const row of rows) {
      if (row.name !== name) continue;
      if (match && match.id !== row.id) return { status: "ambiguous" };
      match = row;
    }
  }
  return match ? { option: geographyOption(match) } : { status: "missing" };
}

export default function useSavedGeography(
  value,
  { load, resource, parentKey, parentId },
) {
  const name = typeof value === "string" ? value : "";
  const enabled =
    Boolean(name) &&
    (!parentKey || (Number.isSafeInteger(parentId) && parentId > 0));
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const key = enabled ? JSON.stringify([name, parentId, attempt]) : null;

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const { signal } = controller;
    const parent = parentKey ? { [parentKey]: parentId } : {};
    resolveSavedGeography(load, resource, name, parent, signal).then(
      (data) => {
        if (!signal.aborted) setResult({ key, ...data });
      },
      (error) => {
        if (!signal.aborted)
          setResult({
            key,
            error: error?.message || "Unable to verify the saved location.",
          });
      },
    );
    return () => controller.abort();
  }, [key, load, name, parentId, parentKey, resource]);

  if (value && typeof value === "object") return { option: value };
  return {
    ...(key && result?.key === key ? result : { loading: Boolean(key) }),
    retry: () => setAttempt((count) => count + 1),
  };
}
