export const DEFAULT_BUDGET = 50000;
export const DEFAULT_RADIUS_KM = 2;
export const GUEST_STORAGE_KEY = 'angiday_guest_preferences_v1';

const sessions = { user: null, admin: null };
let userPreferences = null;
let dietaryCatalog = [];
let dishCategories = [];
let restaurantNames = new Map();
const ids = (value) => Array.isArray(value) ? value.filter((id) => typeof id === 'string' && id.length) : [];

function defaults() {
  return {
    diet_mode: null,
    transport_mode: 'FLEXIBLE',
    restriction_ids: [],
    favorite_dish_category_ids: [],
    favorite_restaurant_ids: [],
    settings: { default_budget: DEFAULT_BUDGET }
  };
}

export function getGuestRawPreferences() {
  const base = defaults();
  try {
    const saved = JSON.parse(localStorage.getItem(GUEST_STORAGE_KEY));
    if (!saved) return base;
    return {
      ...base,
      diet_mode: saved.diet_mode === 'VEGETARIAN' ? saved.diet_mode : null,
      transport_mode: ['WALKING', 'MOTORBIKE', 'FLEXIBLE'].includes(saved.transport_mode) ? saved.transport_mode : base.transport_mode,
      restriction_ids: ids(saved.restriction_ids),
      favorite_dish_category_ids: ids(saved.favorite_dish_category_ids).slice(0, 3),
      favorite_restaurant_ids: ids(saved.favorite_restaurant_ids),
      settings: { default_budget: saved.settings?.default_budget ?? DEFAULT_BUDGET },
      updated_at: saved.updated_at
    };
  } catch {
    return base;
  }
}

export function saveGuestPreferences(changes) {
  localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify({
    ...getGuestRawPreferences(), ...changes, updated_at: new Date().toISOString()
  }));
}

export function clearGuestPreferences() {
  localStorage.removeItem(GUEST_STORAGE_KEY);
}

function currentUser(portal) {
  const session = sessions[portal];
  return session && Date.parse(session.expires_at) > Date.now() ? session.user : null;
}

export function setAuthSession(portal, session) {
  const expectedRole = portal === 'admin' ? 'ADMIN' : 'USER';
  const user = session?.user;
  if (portal === 'user' && user?.user_id !== sessions.user?.user?.user_id) userPreferences = null;
  sessions[portal] = user?.role === expectedRole && user.account_status === 'ACTIVE' ? session : null;
}

export const getSession = () => ({ currentUser: currentUser('user') });
export const hasUserPreferences = () => Boolean(userPreferences);
export function getAdminSession() {
  const currentAdmin = currentUser('admin');
  return { currentAdmin, isAuthenticated: Boolean(currentAdmin) };
}

export function setPreferenceCatalog({ dietary_restrictions, dish_categories }) {
  dietaryCatalog = dietary_restrictions;
  dishCategories = dish_categories;
}

export const getDietaryCatalog = () => dietaryCatalog;
export const getDishCategoryCatalog = () => dishCategories;

export function setRestaurantNames(restaurants) {
  restaurantNames = new Map(restaurants.map((row) => [row.restaurant_id, row.name]));
}

export function getUserPreferences() {
  const user = currentUser('user');
  if (user) return userPreferences ?? { ...defaults(), isGuest: false, saved_restaurants: [] };
  const guest = getGuestRawPreferences();
  return {
    ...guest,
    isGuest: true,
    saved_restaurants: guest.favorite_restaurant_ids.map((restaurant_id) => ({
      restaurant_id,
      name: restaurantNames.get(restaurant_id) ?? `Quán đã lưu (${restaurant_id.slice(0, 8)})`
    }))
  };
}

export function applyServerUserPreferences(preferences) {
  if (preferences?.user_id === currentUser('user')?.user_id) userPreferences = preferences;
}
