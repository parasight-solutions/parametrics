import { useLayoutEffect, useRef, useState } from "react";
import { locationCalendarToday } from "../utils/dateAndTime";
import { isLocationTimezone } from "../utils/locationTimezones";
import {
  downloadCsv,
  fetchAllCsvRows,
  serializeCsv,
} from "../utils/filteredCsv";

export default function useCsvExport({
  fetchPage,
  params,
  locationId,
  timezone,
  recordsKey,
  columns,
  onError,
  scopeVersion,
}) {
  const request = useRef(null);
  const [progress, setProgress] = useState(null);
  const filters = { ...params };
  delete filters.page;
  delete filters.perPage;
  const key = JSON.stringify([locationId, timezone, filters, scopeVersion]);

  useLayoutEffect(
    () => () => {
      if (request.current?.key !== key) return;
      request.current.controller.abort();
      request.current = null;
    },
    [key],
  );

  async function exportCsv() {
    if (!locationId || request.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = { controller, key };
    setProgress({ key, signal, fetched: 0, total: 0 });
    try {
      const rows = await fetchAllCsvRows({
        fetchPage,
        filters: { ...filters, locationId },
        recordsKey,
        signal,
        onProgress: (fetched, total) =>
          setProgress({ key, signal, fetched, total }),
      });
      signal.throwIfAborted();
      const date = locationCalendarToday(
        isLocationTimezone(timezone) ? timezone : "UTC",
      );
      downloadCsv(
        serializeCsv(columns, rows),
        `parametrics-${recordsKey}-${date}.csv`,
      );
    } catch (error) {
      if (!signal.aborted)
        onError(error?.message || "CSV export failed. Try again.");
    } finally {
      if (request.current?.controller === controller) {
        request.current = null;
        setProgress(null);
      }
    }
  }

  const current =
    progress?.key === key && !progress.signal.aborted ? progress : null;
  return {
    exportCsv,
    exporting: Boolean(current),
    label: current?.total
      ? `Exporting ${current.fetched}/${current.total}`
      : "Export CSV",
  };
}
