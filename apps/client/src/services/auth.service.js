import api from "./api.service";

export const authEndpoints = {
  register: (body) => api.post("/auth/register", body),

  login: (body) => api.post("/auth/login", body),

  session: () => api.get("/auth/session"),

  logout: () => api.post("/auth/logout"),
};
