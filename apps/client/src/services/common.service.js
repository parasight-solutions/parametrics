import api from "./api.service";

export const commonEndpoints = {
  getCountries: (params) => api.get(`/countries`, { params }),

  getStates: (params) => api.get(`/states`, { params }),

  getCities: (params) => api.get(`/cities`, { params }),

  getTimezones: (params) => api.get(`/timezones`, { params }),
};
