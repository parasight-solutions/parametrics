import api from "./api.service";

export const commonEndpoints = {
  getCountries: (params, signal) => api.get(`/countries`, { params, signal }),

  getStates: (params, signal) => api.get(`/states`, { params, signal }),

  getCities: (params, signal) => api.get(`/cities`, { params, signal }),

  getTimezones: (params, signal) => api.get(`/timezones`, { params, signal }),
};
