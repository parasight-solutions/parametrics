import api from "./api.service";

export const userEndpoints = {
  getCurrentUser: (signal) => api.get("/users", { signal }),

  updateUser: (body) => api.patch("/users", body),

  getUserImage: () => api.get(`/users/image`),

  updateUserImage: (body) => api.patch("/users/image", body, {
    headers: { "Content-Type": undefined },
  }),

  deleteUserImage: () => api.delete(`/users/image`),

  changePassword: (body) => api.patch(`/users/password`, body),
};
