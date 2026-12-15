import { requestData } from './http.js';

const owner = '/api/v1/owner';
const adminApplications = '/api/v1/admin/owner-applications';
const request = (path, options) => requestData('restaurant-search-service', path, options);
const restaurantPath = (id) => `${owner}/restaurants/${encodeURIComponent(id)}`;

export function listOwnerApplications({ admin = false, status, offset = 0 } = {}) {
  const path = admin ? adminApplications : `${owner}/applications/mine`;
  const query = new URLSearchParams({ offset });
  if (status) query.set('status', status);
  return request(`${path}?${query}`);
}

export function applicationFileUrl(id, kind, { admin = false } = {}) {
  const path = admin ? adminApplications : `${owner}/applications`;
  return `${path}/${encodeURIComponent(id)}/files/${kind}`;
}

export const submitOwnerApplication = (body) => request(`${owner}/applications`, { method: 'POST', body });

export function reviewOwnerApplication(id, decision, body) {
  return request(`${adminApplications}/${encodeURIComponent(id)}/${decision}`, { method: 'POST', body });
}

export const fetchOwnedRestaurants = () => request(`${owner}/restaurants`);
export const fetchOwnedVisitActivity = (id, signal) => request(`${restaurantPath(id)}/visit-activity`, { signal });
export const saveOwnedOperations = (id, body) => request(`${restaurantPath(id)}/operational-info`, { method: 'PATCH', body });
export const saveOwnedVisibility = (id, visibility_status) =>
  request(`${restaurantPath(id)}/status`, { method: 'POST', body: { visibility_status } });
export const saveOwnedPrice = (id, itemId, body) =>
  request(`${restaurantPath(id)}/menu-items/${encodeURIComponent(itemId)}/price`, { method: 'PATCH', body });
