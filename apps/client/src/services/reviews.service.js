import api from "./api.service";

export const reviewsEndpoints = {
  syncReviews: (body) => api.post(`reviews/sync`, body),

  getReviews: (params, signal) => api.get(`reviews`, { params, signal }),

  replyToReview: (reviewId, body) => api.put(`reviews/${reviewId}/reply`, body),

  suggestReply: (reviewId, body = {}) =>
    api.post(`reviews/${reviewId}/suggest-reply`, body),
};
