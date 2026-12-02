import api from "./api.service";

export const locationFirstUi =
  import.meta.env.VITE_LOCATION_FIRST_UI === "true";
export const locationFirstRequest = (
  path,
  { method = "GET", body, signal } = {},
) => api.request({ url: path, method, data: body, signal });
export const googleConnectUrl = `${String(import.meta.env.VITE_APP_BASE_URL || "/api/v1").replace(/\/$/, "")}/integrations/google/start`;
