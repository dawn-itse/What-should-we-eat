const { usesMysql } = require('../../../database/pool');
const RESTRICTION_META = new Map([
  ['71000000-0000-4000-8000-000000000001', { name: 'Hải sản', keywords: ['hải sản', 'tôm', 'cua', 'cá', 'mực', 'ốc'] }],
  ['71000000-0000-4000-8000-000000000002', { name: 'Thịt bò', keywords: ['thịt bò', 'bò'] }],
  ['71000000-0000-4000-8000-000000000003', { name: 'Thịt lợn', keywords: ['thịt lợn', 'heo', 'xá xíu', 'sườn', 'giò', 'chả'] }]
]);

const CATEGORY_META = new Map([
  ['72000000-0000-4000-8000-000000000001', { name: 'Phở, bún, mì', icon_key: 'pho', default_query: 'Phở bò' }],
  ['72000000-0000-4000-8000-000000000002', { name: 'Cơm', icon_key: 'com', default_query: 'Cơm rang' }],
  ['72000000-0000-4000-8000-000000000003', { name: 'Bánh mì, xôi', icon_key: 'banhmi', default_query: 'Bánh mì pate' }],
  ['72000000-0000-4000-8000-000000000004', { name: 'Lẩu, nướng', icon_key: 'hotpot', default_query: 'Lẩu nướng' }],
  ['72000000-0000-4000-8000-000000000005', { name: 'Gà rán, pizza', icon_key: 'burger', default_query: 'Gà rán' }],
  ['72000000-0000-4000-8000-000000000006', { name: 'Cà phê', icon_key: 'coffee', default_query: 'Cà phê sữa' }],
  ['72000000-0000-4000-8000-000000000007', { name: 'Trà sữa', icon_key: 'bobatea', default_query: 'Trà đào' }],
  ['72000000-0000-4000-8000-000000000008', { name: 'Nước ép, sinh tố', icon_key: 'juice', default_query: 'Trà đào cam sả' }]
]);

const DEFAULT_SETTINGS = () => ({
  default_budget: 50000
});

function toIso(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const str = String(value).trim();
  return str.endsWith('Z') ? str : new Date(`${str.replace(' ', 'T')}Z`).toISOString();
}

function parseJson(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return null; }
}

function enrichRestriction(row) {
  const meta = RESTRICTION_META.get(row.restriction_id);
  return {
    restriction_id: row.restriction_id,
    name: row.name,
    keywords: meta?.keywords || [row.name.toLowerCase()]
  };
}

function enrichCategory(row) {
  const meta = CATEGORY_META.get(row.dish_category_id);
  return {
    dish_category_id: row.dish_category_id,
    name: row.name,
    icon_key: meta?.icon_key || 'pho',
    default_query: meta?.default_query || row.name
  };
}

function normalizePreference(row) {
  if (!row) return null;
  const parsed = parseJson(row.settings) || {};
  const defaults = DEFAULT_SETTINGS();
  return {
    user_id: row.user_id,
    diet_mode: row.diet_mode === 'VEGETARIAN' ? 'VEGETARIAN' : null,
    transport_mode: ['WALKING', 'MOTORBIKE', 'FLEXIBLE'].includes(row.transport_mode) ? row.transport_mode : 'FLEXIBLE',
    settings: {
      default_budget: Number(parsed.default_budget) || defaults.default_budget
    },
    updated_at: toIso(row.updated_at)
  };
}

function createMemoryPreferenceStore() {
  const restrictions = [...RESTRICTION_META.entries()].map(([restriction_id, m]) => ({ restriction_id, name: m.name }));
  const categories = [...CATEGORY_META.entries()].map(([dish_category_id, m]) => ({ dish_category_id, name: m.name }));
  const preferences = new Map();
  const userRestrictions = new Map();
  const userDishes = new Map();
  const userFavorites = new Map();
  let lockChain = Promise.resolve();

  const ops = {
    async listCatalog() {
      return {
        dietary_restrictions: restrictions.map(enrichRestriction),
        dish_categories: categories.map(enrichCategory)
      };
    },
    async getUserBundle(userId) {
      return {
        preference: normalizePreference(preferences.get(userId) || null),
        restrictionIds: [...(userRestrictions.get(userId) || [])],
        favoriteDishIds: [...(userDishes.get(userId) || [])],
        favoriteRestaurantIds: [...(userFavorites.get(userId)?.keys() || [])]
      };
    },
    async upsertPreference(userId, { dietMode, transportMode, settings, updatedAt }) {
      const row = {
        user_id: userId,
        diet_mode: dietMode ?? null,
        transport_mode: transportMode || 'FLEXIBLE',
        settings: { ...settings },
        updated_at: toIso(updatedAt)
      };
      preferences.set(userId, row);
      return normalizePreference(row);
    },
    async replaceRestrictions(userId, ids) {
      userRestrictions.set(userId, [...new Set(ids)]);
    },
    async replaceFavoriteDishes(userId, ids) {
      userDishes.set(userId, [...new Set(ids)].slice(0, 3));
    },
    async addFavoriteRestaurant(userId, restaurantId, createdAt) {
      let map = userFavorites.get(userId);
      if (!map) { map = new Map(); userFavorites.set(userId, map); }
      const existed = map.has(restaurantId);
      if (!existed) map.set(restaurantId, toIso(createdAt));
      return !existed;
    },
    async removeFavoriteRestaurant(userId, restaurantId) {
      const map = userFavorites.get(userId);
      return map ? map.delete(restaurantId) : false;
    },
    async clearFavoriteRestaurants(userId) {
      userFavorites.delete(userId);
    }
  };

  return {
    ...ops,
    async transaction(write) {
      const run = lockChain.then(() => write(ops));
      lockChain = run.catch(() => {});
      return run;
    }
  };
}

function statements(db) {
  return {
    async listCatalog() {
      const [[rRows], [cRows]] = await Promise.all([
        db.query('SELECT restriction_id, name FROM dietary_restriction ORDER BY restriction_id ASC'),
        db.query('SELECT dish_category_id, name FROM dish_category ORDER BY dish_category_id ASC')
      ]);
      const cleanRestrictions = rRows.filter((r) => RESTRICTION_META.has(r.restriction_id));
      return {
        dietary_restrictions: (cleanRestrictions.length ? cleanRestrictions : [...RESTRICTION_META.entries()].map(([restriction_id, m]) => ({ restriction_id, name: m.name }))).map(enrichRestriction),
        dish_categories: (cRows.length ? cRows : [...CATEGORY_META.entries()].map(([dish_category_id, m]) => ({ dish_category_id, name: m.name }))).map(enrichCategory)
      };
    },

    async getUserBundle(userId, lock = false) {
      const [pRows] = await db.execute(
        'SELECT * FROM user_preference WHERE user_id = ?' + (lock ? ' FOR UPDATE' : ''),
        [userId]
      );
      const [[rRows], [dRows], [fRows]] = await Promise.all([
        db.execute('SELECT restriction_id FROM user_restriction WHERE user_id = ? ORDER BY restriction_id ASC', [userId]),
        db.execute('SELECT dish_category_id FROM user_favorite_dish WHERE user_id = ? ORDER BY dish_category_id ASC', [userId]),
        db.execute('SELECT restaurant_id FROM favorite_restaurant WHERE user_id = ? ORDER BY created_at DESC', [userId])
      ]);
      return {
        preference: normalizePreference(pRows[0] || null),
        restrictionIds: rRows.map((r) => r.restriction_id).filter((id) => RESTRICTION_META.has(id)),
        favoriteDishIds: dRows.map((d) => d.dish_category_id).slice(0, 3),
        favoriteRestaurantIds: fRows.map((f) => f.restaurant_id)
      };
    },

    async upsertPreference(userId, { dietMode, transportMode, settings, updatedAt }) {
      await db.execute(
        `INSERT INTO user_preference (user_id, diet_mode, transport_mode, settings, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           diet_mode = VALUES(diet_mode),
           transport_mode = VALUES(transport_mode),
           settings = VALUES(settings),
           updated_at = VALUES(updated_at)`,
        [userId, dietMode ?? null, transportMode || 'FLEXIBLE', JSON.stringify(settings), updatedAt]
      );
      const [rows] = await db.execute('SELECT * FROM user_preference WHERE user_id = ?', [userId]);
      return normalizePreference(rows[0]);
    },

    async replaceRestrictions(userId, ids) {
      await db.execute('DELETE FROM user_restriction WHERE user_id = ?', [userId]);
      const unique = [...new Set(ids)];
      for (const restrictionId of unique) {
        await db.execute(
          'INSERT INTO user_restriction (user_id, restriction_id) VALUES (?, ?)',
          [userId, restrictionId]
        );
      }
    },

    async replaceFavoriteDishes(userId, ids) {
      await db.execute('DELETE FROM user_favorite_dish WHERE user_id = ?', [userId]);
      const unique = [...new Set(ids)].slice(0, 3);
      for (const categoryId of unique) {
        await db.execute(
          'INSERT INTO user_favorite_dish (user_id, dish_category_id) VALUES (?, ?)',
          [userId, categoryId]
        );
      }
    },

    async addFavoriteRestaurant(userId, restaurantId, createdAt) {
      const [res] = await db.execute(
        'INSERT IGNORE INTO favorite_restaurant (user_id, restaurant_id, created_at) VALUES (?, ?, ?)',
        [userId, restaurantId, createdAt]
      );
      return res.affectedRows > 0;
    },

    async removeFavoriteRestaurant(userId, restaurantId) {
      const [res] = await db.execute(
        'DELETE FROM favorite_restaurant WHERE user_id = ? AND restaurant_id = ?',
        [userId, restaurantId]
      );
      return res.affectedRows > 0;
    },

    async clearFavoriteRestaurants(userId) {
      await db.execute('DELETE FROM favorite_restaurant WHERE user_id = ?', [userId]);
    }
  };
}

function openPreferenceStore(pool) {
  const mysqlStore = {
    ...statements(pool),
    async transaction(write) {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const result = await write(statements(connection));
        await connection.commit();
        return result;
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }
  };

  let memoryStore = null;
  const active = () => {
    if (usesMysql('preference')) return mysqlStore;
    if (!memoryStore) {
      memoryStore = createMemoryPreferenceStore();
      console.log('[user-preference] Chưa bật MySQL: dùng kho in-memory.');
    }
    return memoryStore;
  };

  return new Proxy(mysqlStore, {
    get(_target, prop) {
      const store = active();
      const val = store[prop];
      return typeof val === 'function' ? val.bind(store) : val;
    }
  });
}

module.exports = {
  openPreferenceStore,
  createMemoryPreferenceStore,
  DEFAULT_SETTINGS,
  RESTRICTION_META,
  CATEGORY_META
};
