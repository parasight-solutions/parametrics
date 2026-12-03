import { useEffect, useState } from "react";
import PageHeader from "../../components/ui/PageHeader";
import CustomButton from "../../components/ui/CustomButton";
import Badge from "../../components/ui/Badge";
import useApi from "../../hooks/useApi";
import { useLocation } from "../../context/location/useLocation";
import {
  downloadReport,
  reportsEndpoints,
} from "../../services/reports.service";

const Reports = () => {
  const { activeLocation } = useLocation();
  const { loading, callApi } = useApi();
  const [history, setHistory] = useState(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!activeLocation) return;
    const controller = new AbortController();
    callApi(
      "loadingHistory",
      () => reportsEndpoints.history(activeLocation, controller.signal),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (!controller.signal.aborted)
            setHistory({ ...data, locationId: activeLocation });
        },
        onError: (error) => {
          if (!controller.signal.aborted)
            setError(error.message || "Unable to load report history.");
        },
      },
    );
    return () => controller.abort();
  }, [activeLocation, callApi, revision]);

  const refreshReports = () => {
    setError("");
    setHistory(null);
    setRevision((current) => current + 1);
  };

  const downloadOutput = (runId, { format, filename }) => {
    setError("");
    return callApi(
      `download:${runId}:${format}`,
      () => downloadReport(runId, format, filename),
      {
        onError: (error) =>
          setError(error.message || "Unable to download the report."),
      },
    );
  };

  const runs =
    history?.locationId === activeLocation ? history.report_runs : null;
  const downloading = Object.keys(loading).some(
    (key) => key.startsWith("download:") && loading[key],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        heading="Reports"
        subHeading="View reports for the selected location. Generate a new report from Dashboard."
      />
      {!activeLocation ? (
        <p>Select a location to view report history.</p>
      ) : (
        <>
          <div>
            <CustomButton
              name="Refresh"
              variant="purple_white"
              onClick={refreshReports}
            />
          </div>
          {error && <p role="alert">{error}</p>}
          {!runs && !error && <p role="status">Loading report history…</p>}
          {runs?.length === 0 && <p>No reports for this location.</p>}
          {runs?.map((run) => (
            <section
              key={run.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-300 p-4 text-sm"
            >
              <div>
                <h2 className="font-medium">{run.report_name}</h2>
                <p className="text-gray-600">
                  {run.created_at
                    ? new Date(run.created_at).toLocaleString()
                    : ""}
                </p>
              </div>
              <Badge
                variant={run.status === "succeeded" ? "green" : "gray"}
                text={run.status}
              />
              <div className="flex flex-wrap gap-2">
                {(run.outputs || [])
                  .filter(
                    ({ status, storage_key, storage_provider }) =>
                      status === "succeeded" && storage_key && storage_provider,
                  )
                  .map((output) => {
                    const id = `${run.id}:${output.format}`;
                    return (
                      <CustomButton
                        key={id}
                        variant="purple_white"
                        loading={loading[`download:${id}`]}
                        disabled={downloading}
                        name={`Download ${output.format.toUpperCase()}`}
                        onClick={() => downloadOutput(run.id, output)}
                      />
                    );
                  })}
              </div>
            </section>
          ))}
          {runs && history.pagination?.has_more && (
            <p>Showing the 100 most recent reports.</p>
          )}
        </>
      )}
    </div>
  );
};

export default Reports;
