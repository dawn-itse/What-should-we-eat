import { requestData } from './http.js';

const requestCatalog = (path, options) => requestData('restaurant-search-service', path, options);
const PUBLIC_RESTAURANTS = '/api/v1/restaurants';
const ADMIN_RESTAURANTS = '/api/v1/admin/restaurants';

export async function fetchRestaurantList({ admin = false, signal } = {}) {
  const path = admin ? ADMIN_RESTAURANTS : PUBLIC_RESTAURANTS;
  const restaurants = [];
  let offset = 0;
  while (true) {
    const result = await requestCatalog(`${path}?limit=100&offset=${offset}`, { signal });
    if (!result.ok) return result;
    const page = result.data.restaurants;
    restaurants.push(...page);
    offset += page.length;
    if (!page.length || offset >= result.data.total) return { ok: true, data: restaurants };
  }
}

export async function fetchRestaurantMenu(id, signal) {
  const result = await requestCatalog(`${PUBLIC_RESTAURANTS}/${encodeURIComponent(id)}/menu`, { signal });
  if (!result.ok) return result;
  return { ok: true, data: result.data.menu_items.map((item) => ({
    ...item,
    id: item.menu_item_id,
    hasPrice: Boolean(item.current_price),
    minPrice: item.current_price?.min_price ?? null,
    maxPrice: item.current_price?.max_price ?? null
  })) };
}

export function fetchAdminRestaurant(id, signal) {
  return requestCatalog(`${ADMIN_RESTAURANTS}/${encodeURIComponent(id)}`, { signal });
}

export function saveRestaurantOperationalInfo(id, body) {
  return requestCatalog(`${ADMIN_RESTAURANTS}/${encodeURIComponent(id)}/operational-info`, {
    method: 'PATCH', body
  });
}

export function setRestaurantVerified(id, verified, actorId) {
  return requestCatalog(`${ADMIN_RESTAURANTS}/${encodeURIComponent(id)}/verify`, {
    method: 'POST', body: { verified, acted_by: actorId }
  });
}

export function setAdminRestaurantVisibility(id, visibility_status, acted_by) {
  return requestCatalog(`${ADMIN_RESTAURANTS}/${encodeURIComponent(id)}/status`, {
    method: 'POST', body: { visibility_status, acted_by }
  });
}

export function withdrawMenuPrice(id, actorId) {
  return requestCatalog(`/api/v1/admin/menu-items/${encodeURIComponent(id)}/prices/withdraw`, {
    method: 'POST', body: { acted_by: actorId }
  });
}
