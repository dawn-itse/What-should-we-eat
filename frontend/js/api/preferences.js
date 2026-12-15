import { emitServiceTrace, requestData } from './http.js';

const requestPref = (path, options) => requestData('user-preference-service', path, options);

export async function fetchPreferenceCatalog(signal) {
  const res = await requestPref('/api/v1/preferences/catalog', { signal });
  if (res.ok) {
    emitServiceTrace(
      'user-preference-service',
      'GET /api/v1/preferences/catalog',
      `Đồng bộ ${res.data.dietary_restrictions?.length || 0} hạn chế & ${res.data.dish_categories?.length || 0} nhóm món`
    );
  }
  return res;
}

export async function fetchUserPreferencesApi(signal) {
  return requestPref('/api/v1/user/preferences', { signal });
}

export async function syncGuestPreferencesApi(guestPrefs = {}) {
  const res = await requestPref('/api/v1/user/preferences/sync', {
    method: 'POST',
    body: {
      diet_mode: guestPrefs.diet_mode === 'VEGETARIAN' ? 'VEGETARIAN' : null,
      transport_mode: guestPrefs.transport_mode || 'FLEXIBLE',
      restriction_ids: guestPrefs.restriction_ids || [],
      favorite_dish_category_ids: guestPrefs.favorite_dish_category_ids || [],
      favorite_restaurant_ids: guestPrefs.favorite_restaurant_ids || [],
      settings: guestPrefs.settings || undefined
    }
  });
  if (res.ok) {
    emitServiceTrace(
      'user-preference-service',
      'POST /api/v1/user/preferences/sync',
      `Đồng bộ hồ sơ cá nhân hóa & ${res.data.favorite_restaurant_ids?.length || 0} quán đã lưu`
    );
  }
  return res;
}

export async function saveUserPreferencesApi({ diet_mode, transport_mode, restriction_ids, favorite_dish_category_ids, settings }) {
  const res = await requestPref('/api/v1/user/preferences', {
    method: 'PUT',
    body: {
      ...(diet_mode !== undefined ? { diet_mode: diet_mode === 'VEGETARIAN' ? 'VEGETARIAN' : null } : {}),
      ...(transport_mode !== undefined ? { transport_mode } : {}),
      ...(restriction_ids !== undefined ? { restriction_ids } : {}),
      ...(favorite_dish_category_ids !== undefined ? { favorite_dish_category_ids } : {}),
      ...(settings !== undefined ? { settings } : {})
    }
  });
  if (res.ok) {
    emitServiceTrace(
      'user-preference-service',
      'PUT /api/v1/user/preferences',
      `Lưu USER_PREFERENCE lên MySQL (diet=${res.data.diet_mode || 'NONE'}, transport=${res.data.transport_mode})`
    );
  }
  return res;
}

export async function resetUserPreferencesApi() {
  const res = await requestPref('/api/v1/user/preferences', { method: 'DELETE' });
  if (res.ok) {
    emitServiceTrace('user-preference-service', 'DELETE /api/v1/user/preferences', 'Đã xoá toàn bộ cá nhân hóa trên máy chủ');
  }
  return res;
}

export async function addFavoriteRestaurantApi(restaurantId) {
  const res = await requestPref('/api/v1/user/favorites', {
    method: 'POST',
    body: { restaurant_id: restaurantId }
  });
  if (res.ok) {
    emitServiceTrace('user-preference-service', 'POST /api/v1/user/favorites', `Lưu FAVORITE_RESTAURANT (${restaurantId.slice(0, 8)})`);
  }
  return res;
}

export async function removeFavoriteRestaurantApi(restaurantId) {
  const res = await requestPref(`/api/v1/user/favorites/${encodeURIComponent(restaurantId)}`, {
    method: 'DELETE'
  });
  if (res.ok) {
    emitServiceTrace('user-preference-service', 'DELETE /api/v1/user/favorites', `Bỏ lưu FAVORITE_RESTAURANT (${restaurantId.slice(0, 8)})`);
  }
  return res;
}
