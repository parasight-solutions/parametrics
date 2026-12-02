import { useEffect, useState } from "react";

export function useLocationFirstCapability(request, enabled, name) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    request("/integrations/google/selection", { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setResult({ enabled: data[name] === true });
    }).catch((error) => {
      if (!controller.signal.aborted) setResult({ enabled: false, error: error.message });
    });
    return () => controller.abort();
  }, [request, enabled, name]);
  return enabled ? result : { enabled: false };
}
