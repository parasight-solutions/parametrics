import api from "./api.service";

export function dashboardReportPayload(locationId, details, range) {
  return {
    location_id: locationId,
    report_key: "dashboard_snapshot",
    report_name: "Dashboard snapshot",
    date_range: { start: range.startDate, end: range.endDate },
    requested_formats: ["pdf", "xlsx"],
    dashboard_snapshot: {
      title: "Google Business Profile performance",
      provider: "google",
      metrics: (details.metrics || []).map(({ metric, total }) => ({
        metric,
        total,
      })),
    },
  };
}

export const reportsEndpoints = {
  generate: (payload) => api.post("/reports/dashboard-snapshot", payload),

  getHistory: ({ locationId, page, perPage, status, dateFrom, dateTo }, signal) =>
    api.get("/reports/runs", {
      params: {
        locationId,
        page,
        perPage,
        status: status === "all" ? undefined : status,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      },
      signal,
    }),

  download: (runId, format) =>
    api.get(
      `/reports/runs/${encodeURIComponent(runId)}/outputs/${encodeURIComponent(format)}`,
      { responseType: "blob" },
    ),
};

export async function downloadReport(runId, format, filename) {
  const response = await reportsEndpoints.download(runId, format);
  const href = URL.createObjectURL(response.data);
  const link = document.createElement("a");
  link.href = href;
  link.download = filename || `report.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
