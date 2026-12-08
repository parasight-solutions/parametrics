import api from "./api.service";

export const reportsEndpoints = {
  generate: (payload) => api.post("/reports/dashboard-snapshot", payload),

  getComparison: (params, signal) =>
    api.get("/reports/comparison", { params, signal }),

  getHistory: (params, signal) =>
    api.get("/reports/runs", {
      params,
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
