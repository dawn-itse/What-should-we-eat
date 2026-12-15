import { requestData } from './http.js';

const path = '/api/v1/visit-intents';
const request = (url, options) => requestData('restaurant-search-service', url, options);
export const readVisitCount = (id, signal) => request(`${path}/count/${encodeURIComponent(id)}`, { signal });
export const readMyVisit = (signal) => request(`${path}/mine`, { signal });
export const confirmVisit = (restaurant_id, travel_minutes, dwell_minutes) =>
  request(path, { method: 'POST', body: { restaurant_id, travel_minutes, dwell_minutes } });
export const endVisit = (id, action) => request(`${path}/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
