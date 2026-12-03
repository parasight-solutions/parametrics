import api from "./api.service";

const google = "/integrations/google";

export const googleSelectionEndpoints = {
  getSelection: (signal) => api.get(`${google}/selection`, { signal }),

  saveSelection: (payload) => api.put(`${google}/selection`, payload),

  getAccounts: (signal) =>
    api.get(`${google}/accounts`, { params: { scope: "selected" }, signal }),

  getAccountLocations: (accountName, signal) =>
    api.get(`${google}/locations/preview`, { params: { accountName }, signal }),

  saveConfiguration: (payload) => api.post(`${google}/configure`, payload),
};

export const locationEndpoints = {
  getSelectedLocations: (signal) =>
    api.get("/locations", { params: { scope: "selected" }, signal }),

  getImportableLocations: ({ accountName, integrationId }, signal) =>
    api.get(`${google}/locations`, {
      params: { scope: "selected", accountName, integrationId },
      signal,
    }),

  importLocations: (payload) => api.post(`${google}/locations/import`, payload),
};

export const googleConnectUrl = `${String(import.meta.env.VITE_APP_BASE_URL || "/api/v1").replace(/\/$/, "")}/integrations/google/start`;
