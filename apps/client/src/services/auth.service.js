import api from "./api.service";

export const authEndpoints = {
  register: (body) => api.post("/auth/register", body),

  login: (body) => api.post("/auth/login", body),

  session: (signal) => api.get("/auth/session", signal ? { signal } : undefined),

  logout: () => api.post("/auth/logout"),

  forgotPassword: (body) => api.post("/auth/forgot-password", body),

  resetPassword: (body) => api.post("/auth/reset-password", body),
};
