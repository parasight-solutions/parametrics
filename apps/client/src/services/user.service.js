import api from "./api.service";

export const userEndpoints = {
  getCurrentUser: () => api.get("/users"),

  updateUser: (body) => api.patch("/users", body),

  getUserImage: () => api.get(`/users/image`),

  updateUserImage: (body) => api.patch(`/users/image`, body),

  deleteUserImage: () => api.delete(`/users/image`),

  changePassword: (body) => api.patch(`/users/password`, body),
};
