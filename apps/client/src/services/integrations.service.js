import api from "./api.service";

import { BASE_URL } from "../constant";

const google = "/integrations/google";

export const googleConnectUrl = `${String(BASE_URL || "/api/v1").replace(/\/$/, "")}${google}/start`;

export const integrationsEndpoints = {
  getPerformanceSeries: (params, signal) =>
    api.get("/integrations/google/performance-series", { params, signal }),

  getSelection: (signal) => api.get(`${google}/selection`, { signal }),

  getConnections: (signal) => api.get(`${google}/connections`, { signal }),

  switchIdentity: (payload) => api.put(`${google}/active`, payload),

  saveSelection: (payload) => api.put(`${google}/selection`, payload),

  getAccounts: (signal, integrationId) =>
    api.get(`${google}/accounts`, {
      params: { scope: "selected", integrationId },
      signal,
    }),

  getAccountLocations: (params, signal) =>
    api.get(`${google}/locations/preview`, { params, signal }),

  saveConfiguration: (payload) => api.post(`${google}/configure`, payload),
  
  disconnectGoogle: (payload) => api.post(`${google}/disconnect`, payload),

  getSelectedLocations: (signal) =>
    api.get("/locations", { params: { scope: "selected" }, signal }),

  rememberLocation: (payload) => api.patch("/locations/active", payload),

  getImportableLocations: (params, signal) =>
    api.get(`${google}/locations`, {
      params: { scope: "selected", ...params },
      signal,
    }),

  importLocations: (payload) => api.post(`${google}/locations/import`, payload),
};
