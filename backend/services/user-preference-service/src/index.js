const express = require('express');
const { createServicePool, usesMysql } = require('../../../database/pool');
const { reply, fail, jsonBody, methodNotAllowed, listenService } = require('../../../lib/http');

const pool = createServicePool('preference');
const { openPreferenceStore, DEFAULT_SETTINGS } = require('./store');
const { openAuthClient } = require('../../../lib/auth-client');

const ID_RE = /^[A-Za-z0-9-]{1,36}$/;
const ALLOWED_DIET_MODES = ['VEGETARIAN'];
const ALLOWED_TRANSPORT_MODES = ['WALKING', 'MOTORBIKE', 'FLEXIBLE'];
const MAX_FAVORITE_DISHES = 3;

const SEED_RESTAURANT_NAMES = new Map([
  ['20000000-0000-4000-8000-000000000001', 'Pho Bo 158 - Quan Nhan'],
  ['20000000-0000-4000-8000-000000000002', 'Mạnh Đạt - Phở Bò, Cơm Rang'],
  ['20000000-0000-4000-8000-000000000003', 'Phở Bò Nam Định - Hoàng Ngân'],
  ['20000000-0000-4000-8000-000000000004', 'Bún Riêu Cua Cô Hương - Nhân Chính'],
  ['20000000-0000-4000-8000-000000000005', 'Bánh Mì Pate & Cà Phê Phố Cũ'],
  ['20000000-0000-4000-8000-000000000006', 'Phở Bò Tái Lăn - Ngụy Như Kon Tum']
]);

function sanitizeSettings(raw, current = DEFAULT_SETTINGS()) {
  const base = current || DEFAULT_SETTINGS();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const budget = raw.default_budget !== undefined ? Number(raw.default_budget) : base.default_budget;
  const safeBudget = Number.isInteger(budget) && budget >= 1000 && budget <= 10_000_000 ? budget : base.default_budget;
  return {
    default_budget: safeBudget
  };
}

function createPreferenceRouter({
  store = openPreferenceStore(pool),
  authUrl,
  auth = openAuthClient(authUrl),
  catalogUrl,
  internalToken
} = {}) {
  const router = express.Router();

  function getCatalogBase() {
    return (catalogUrl || process.env.CATALOG_SERVICE_URL || process.env.RESTAURANT_SEARCH_SERVICE_URL ||
      `http://localhost:${Number(process.env.RESTAURANT_SEARCH_PORT) || 4003}`).replace(/\/+$/, '');
  }

  function getInternalSecret() {
    return String(internalToken ?? process.env.INTERNAL_API_TOKEN ?? '').trim();
  }

  async function lookupRestaurantName(restaurantId) {
    if (!ID_RE.test(String(restaurantId || ''))) return null;
    const secret = getInternalSecret();
    if (secret) {
      try {
        const res = await fetch(`${getCatalogBase()}/api/internal/v1/restaurants/${encodeURIComponent(restaurantId)}`, {
          headers: { Accept: 'application/json', 'X-Internal-Token': secret },
          signal: AbortSignal.timeout(3000)
        });
        if (res.ok) {
          const payload = await res.json().catch(() => null);
          if (payload?.data?.name) return payload.data.name;
        }
      } catch {
        // Fallback sang tên đã biết nếu catalog tạm bận
      }
    }
    return SEED_RESTAURANT_NAMES.get(restaurantId) || `Quán đã lưu (${restaurantId.slice(0, 8)})`;
  }

  const requireUser = async (req, res, next) => {
    const actor = await auth.session(req.headers.cookie, 'USER');
    if (!actor) {
      return fail(res, 401, 'Bạn cần đăng nhập để đồng bộ cá nhân hóa trên máy chủ (Khách dùng localStorage).');
    }
    if (actor.role !== 'USER') {
      return fail(res, 403, 'Chỉ tài khoản Người dùng (USER) mới dùng hồ sơ cá nhân hóa.');
    }
    if (actor.account_status !== 'ACTIVE') {
      return fail(res, 403, `Tài khoản đang ở trạng thái ${actor.account_status}.`);
    }
    res.locals.user = actor;
    next();
  };

  async function formatUserResponse(userId, displayName) {
    const bundle = await store.getUserBundle(userId);
    const defaults = DEFAULT_SETTINGS();
    const pref = bundle.preference;
    const savedNames = await Promise.all(
      bundle.favoriteRestaurantIds.map(async (id) => ({
        restaurant_id: id,
        name: await lookupRestaurantName(id)
      }))
    );

    return {
      user_id: userId,
      isGuest: false,
      storageSource: `USER_PREFERENCE (${displayName || 'Người dùng'})`,
      diet_mode: pref?.diet_mode ?? null,
      transport_mode: pref?.transport_mode || 'FLEXIBLE',
      restriction_ids: bundle.restrictionIds,
      favorite_dish_category_ids: bundle.favoriteDishIds,
      favorite_restaurant_ids: bundle.favoriteRestaurantIds,
      saved_restaurants: savedNames.filter((r) => r.name),
      settings: pref?.settings || defaults,
      updated_at: pref?.updated_at || null
    };
  }

  // Healthcheck
  router.get('/api/v1/preferences/health', (_req, res) =>
    reply(res, 200, {
      success: true,
      data: {
        service: 'user-preference-service',
        owned_tables: [
          'USER_PREFERENCE',
          'DIETARY_RESTRICTION',
          'USER_RESTRICTION',
          'DISH_CATEGORY',
          'USER_FAVORITE_DISH',
          'FAVORITE_RESTAURANT'
        ]
      }
    })
  );

  // Danh mục kiêng ăn & nhóm món yêu thích (Guest & User đều đọc được)
  router.get('/api/v1/preferences/catalog', async (_req, res) => {
    const catalog = await store.listCatalog();
    return reply(res, 200, {
      success: true,
      data: {
        ...catalog,
        allowed_diet_modes: ALLOWED_DIET_MODES,
        allowed_transport_modes: ALLOWED_TRANSPORT_MODES,
        max_favorite_dishes: MAX_FAVORITE_DISHES
      }
    });
  });
  router.all('/api/v1/preferences/catalog', methodNotAllowed('GET'));

  // Đọc hồ sơ cá nhân hóa của tài khoản đang đăng nhập
  router.get('/api/v1/user/preferences', requireUser, async (_req, res) => {
    const data = await formatUserResponse(res.locals.user.user_id, res.locals.user.display_name);
    return reply(res, 200, { success: true, data });
  });

  // Lưu / cập nhật hồ sơ cá nhân hóa (UC-07)
  router.put('/api/v1/user/preferences', requireUser, jsonBody, async (req, res) => {
    const userId = res.locals.user.user_id;
    const catalog = await store.listCatalog();
    const validRestrictions = new Set(catalog.dietary_restrictions.map((r) => r.restriction_id));
    const validCategories = new Set(catalog.dish_categories.map((c) => c.dish_category_id));

    let nextDiet;
    if (req.body.diet_mode !== undefined) {
      if (req.body.diet_mode !== null && !ALLOWED_DIET_MODES.includes(req.body.diet_mode)) {
        return fail(res, 400, 'Chế độ ăn chỉ hỗ trợ VEGETARIAN (Ăn chay) hoặc để trống (null).');
      }
      nextDiet = req.body.diet_mode;
    }

    let nextTransport;
    if (req.body.transport_mode !== undefined) {
      if (!ALLOWED_TRANSPORT_MODES.includes(req.body.transport_mode)) {
        return fail(res, 400, `transport_mode phải là một trong: ${ALLOWED_TRANSPORT_MODES.join(', ')}.`);
      }
      nextTransport = req.body.transport_mode;
    }

    let cleanRestrictions;
    if (req.body.restriction_ids !== undefined) {
      if (!Array.isArray(req.body.restriction_ids)) {
        return fail(res, 400, 'restriction_ids phải là một mảng.');
      }
      cleanRestrictions = [...new Set(req.body.restriction_ids)];
      if (cleanRestrictions.some((id) => typeof id !== 'string' || !validRestrictions.has(id))) {
        return fail(res, 400, 'Có mã hạn chế ăn uống không hợp lệ hoặc không còn được hỗ trợ.');
      }
    }

    let cleanDishes;
    if (req.body.favorite_dish_category_ids !== undefined) {
      if (!Array.isArray(req.body.favorite_dish_category_ids)) {
        return fail(res, 400, 'favorite_dish_category_ids phải là một mảng.');
      }
      cleanDishes = [...new Set(req.body.favorite_dish_category_ids)];
      if (cleanDishes.length > MAX_FAVORITE_DISHES) {
        return fail(res, 400, `Chỉ được chọn tối đa ${MAX_FAVORITE_DISHES} nhóm món yêu thích.`);
      }
      if (cleanDishes.some((id) => typeof id !== 'string' || !validCategories.has(id))) {
        return fail(res, 400, 'Có mã nhóm món yêu thích không hợp lệ.');
      }
    }

    await store.transaction(async (tx) => {
      const existing = await tx.getUserBundle(userId, true);
      const currentPref = existing.preference;
      await tx.upsertPreference(userId, {
        dietMode: nextDiet !== undefined ? nextDiet : (currentPref?.diet_mode ?? null),
        transportMode: nextTransport !== undefined ? nextTransport : (currentPref?.transport_mode || 'FLEXIBLE'),
        settings: sanitizeSettings(req.body.settings, currentPref?.settings),
        updatedAt: new Date()
      });
      if (cleanRestrictions !== undefined) await tx.replaceRestrictions(userId, cleanRestrictions);
      if (cleanDishes !== undefined) await tx.replaceFavoriteDishes(userId, cleanDishes);
    });

    const data = await formatUserResponse(userId, res.locals.user.display_name);
    return reply(res, 200, { success: true, data });
  });

  // Xoá toàn bộ thông tin cá nhân hóa ("Xoá thông tin")
  router.delete('/api/v1/user/preferences', requireUser, async (_req, res) => {
    const userId = res.locals.user.user_id;
    await store.transaction(async (tx) => {
      const existing = await tx.getUserBundle(userId, true);
      await tx.upsertPreference(userId, {
        dietMode: null,
        transportMode: 'FLEXIBLE',
        settings: existing.preference?.settings || DEFAULT_SETTINGS(),
        updatedAt: new Date()
      });
      await tx.replaceRestrictions(userId, []);
      await tx.replaceFavoriteDishes(userId, []);
      await tx.clearFavoriteRestaurants(userId);
    });
    const data = await formatUserResponse(userId, res.locals.user.display_name);
    return reply(res, 200, { success: true, data });
  });
  router.all('/api/v1/user/preferences', methodNotAllowed('GET', 'PUT', 'DELETE'));

  // Đồng bộ sở thích cục bộ của Guest vào tài khoản khi vừa đăng nhập (UC-07 bước 5)
  router.post('/api/v1/user/preferences/sync', requireUser, jsonBody, async (req, res) => {
    const userId = res.locals.user.user_id;
    const catalog = await store.listCatalog();
    const validRestrictions = new Set(catalog.dietary_restrictions.map((r) => r.restriction_id));
    const validCategories = new Set(catalog.dish_categories.map((c) => c.dish_category_id));

    await store.transaction(async (tx) => {
      const existing = await tx.getUserBundle(userId, true);
      // Nếu tài khoản chưa từng lưu hồ sơ trên server thì nhập tùy chọn Guest hợp lệ sang
      if (!existing.preference) {
        const guestDiet = ALLOWED_DIET_MODES.includes(req.body.diet_mode) ? req.body.diet_mode : null;
        const guestTransport = ALLOWED_TRANSPORT_MODES.includes(req.body.transport_mode)
          ? req.body.transport_mode
          : 'FLEXIBLE';
        const guestRestrictions = Array.isArray(req.body.restriction_ids)
          ? [...new Set(req.body.restriction_ids)].filter((id) => typeof id === 'string' && validRestrictions.has(id))
          : [];
        const guestDishes = Array.isArray(req.body.favorite_dish_category_ids)
          ? [...new Set(req.body.favorite_dish_category_ids)]
              .filter((id) => typeof id === 'string' && validCategories.has(id))
              .slice(0, MAX_FAVORITE_DISHES)
          : [];

        await tx.upsertPreference(userId, {
          dietMode: guestDiet,
          transportMode: guestTransport,
          settings: sanitizeSettings(req.body.settings),
          updatedAt: new Date()
        });
        if (guestRestrictions.length) await tx.replaceRestrictions(userId, guestRestrictions);
        if (guestDishes.length) await tx.replaceFavoriteDishes(userId, guestDishes);
      }

      if (Array.isArray(req.body.favorite_restaurant_ids)) {
        const now = new Date();
        for (const restId of [...new Set(req.body.favorite_restaurant_ids)]) {
          if (typeof restId === 'string' && ID_RE.test(restId)) {
            await tx.addFavoriteRestaurant(userId, restId, now);
          }
        }
      }
    });

    const data = await formatUserResponse(userId, res.locals.user.display_name);
    return reply(res, 200, { success: true, data });
  });
  router.all('/api/v1/user/preferences/sync', methodNotAllowed('POST'));

  // Quản lý danh sách quán yêu thích (FAVORITE_RESTAURANT)
  router.get('/api/v1/user/favorites', requireUser, async (_req, res) => {
    const data = await formatUserResponse(res.locals.user.user_id, res.locals.user.display_name);
    return reply(res, 200, {
      success: true,
      data: {
        favorite_restaurant_ids: data.favorite_restaurant_ids,
        saved_restaurants: data.saved_restaurants
      }
    });
  });

  router.post('/api/v1/user/favorites', requireUser, jsonBody, async (req, res) => {
    const restaurantId = String(req.body.restaurant_id || req.body.restaurantId || '').trim();
    if (!ID_RE.test(restaurantId)) return fail(res, 400, 'restaurant_id không hợp lệ.');
    const added = await store.addFavoriteRestaurant(res.locals.user.user_id, restaurantId, new Date());
    const data = await formatUserResponse(res.locals.user.user_id, res.locals.user.display_name);
    return reply(res, added ? 201 : 200, {
      success: true,
      data: {
        added,
        favorite_restaurant_ids: data.favorite_restaurant_ids,
        saved_restaurants: data.saved_restaurants
      }
    });
  });
  router.all('/api/v1/user/favorites', methodNotAllowed('GET', 'POST'));

  router.delete('/api/v1/user/favorites/:restaurantId', requireUser, async (req, res) => {
    const restaurantId = String(req.params.restaurantId || '').trim();
    if (!ID_RE.test(restaurantId)) return fail(res, 400, 'restaurant_id không hợp lệ.');
    const removed = await store.removeFavoriteRestaurant(res.locals.user.user_id, restaurantId);
    const data = await formatUserResponse(res.locals.user.user_id, res.locals.user.display_name);
    return reply(res, 200, {
      success: true,
      data: {
        removed,
        favorite_restaurant_ids: data.favorite_restaurant_ids,
        saved_restaurants: data.saved_restaurants
      }
    });
  });

  return router;
}

if (require.main === module) {
  listenService(createPreferenceRouter(), Number(process.env.PREFERENCE_PORT) || 4006, 'User Preference Service', usesMysql('preference') ? pool : undefined);
}

module.exports = { createPreferenceRouter, ALLOWED_DIET_MODES, ALLOWED_TRANSPORT_MODES };
