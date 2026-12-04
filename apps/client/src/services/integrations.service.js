import api from "./api.service";

export const integrationsEndpoints = {
  getPerformanceSeries: (params) =>
    api.get("/integrations/google/performance-series", { params }),
};
