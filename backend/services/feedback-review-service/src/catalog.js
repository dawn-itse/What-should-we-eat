const { randomUUID } = require('node:crypto');

const ID_PATTERN = /^[A-Za-z0-9-]{1,36}$/;

function normalizeText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasCoords(lat, lng) {
  return lat !== null && lat !== undefined && lat !== '' &&
    lng !== null && lng !== undefined && lng !== '' &&
    Number.isFinite(Number(lat)) && Math.abs(Number(lat)) <= 90 &&
    Number.isFinite(Number(lng)) && Math.abs(Number(lng)) <= 180;
}

function isNetworkError(err) {
  if (!err) return false;
  if (['AbortError', 'TimeoutError'].includes(err.name)) return true;
  if (['ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET'].includes(err.code)) return true;
  if (err.cause && isNetworkError(err.cause)) return true;
  return err instanceof TypeError && /fetch failed/i.test(err.message);
}

function cleanLocationPayload(loc) {
  if (loc?.provider === 'GOONG' && loc.provider_place_id && loc.geocoded_at) {
    return {
      provider: 'GOONG',
      provider_place_id: String(loc.provider_place_id).trim(),
      address_text: String(loc.address_text).trim(),
      latitude: Number(loc.latitude),
      longitude: Number(loc.longitude),
      ...(loc.commune !== undefined ? { commune: loc.commune } : {}),
      ...(loc.province !== undefined ? { province: loc.province } : {}),
      ...(loc.deprecated_address_text !== undefined ? { deprecated_address_text: loc.deprecated_address_text } : {}),
      geocoded_at: new Date(loc.geocoded_at).toISOString()
    };
  }
  return {
    provider: 'MANUAL',
    provider_place_id: null,
    address_text: String(loc.address_text).trim(),
    latitude: Number(loc.latitude),
    longitude: Number(loc.longitude),
    geocoded_at: null
  };
}

const SEED_CATALOG = () => ({
  restaurants: [
    ['20000000-0000-4000-8000-000000000001', 'pho-bo-158-quan-nhan', 'Pho Bo 158 - Quan Nhan', '0904158156', '2024-01-16T09:00:00.000Z', '21:00'],
    ['20000000-0000-4000-8000-000000000002', 'manh-dat-pho-bo-com-rang', 'Mạnh Đạt - Phở Bò, Cơm Rang', '0912820082', null, '22:00'],
    ['20000000-0000-4000-8000-000000000003', 'pho-bo-gia-truyen-hoang-ngan', 'Phở Bò Nam Định - Hoàng Ngân', '0988112112', '2024-02-11T08:00:00.000Z', '14:00'],
    ['20000000-0000-4000-8000-000000000004', 'bun-rieu-cua-co-huong', 'Bún Riêu Cua Cô Hương - Nhân Chính', '0977241160', '2024-04-02T08:30:00.000Z', '13:30'],
    ['20000000-0000-4000-8000-000000000005', 'banh-mi-pate-chao-le-van-luong', 'Bánh Mì Pate & Cà Phê Phố Cũ', '0936420042', '2024-04-05T07:05:00.000Z', '20:00'],
    ['20000000-0000-4000-8000-000000000006', 'pho-thin-lo-duc-chi-nhanh', 'Phở Bò Tái Lăn - Ngụy Như Kon Tum', '0963950095', null, '21:30']
  ].map(([restaurant_id, slug, name, phone, verified_at, open_until]) => ({
    restaurant_id, slug, name, description: name, phone,
    visibility_status: 'PUBLISHED', verified_at,
    verified_by: verified_at ? '00000000-0000-4000-8000-000000000001' : null,
    source_type: 'OSM', open_until
  })),
  locations: [
    ['21000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '156 P. Quan Nhân, Nhân Chính, Thanh Xuân', 21.0086, 105.8095, 'OSM', 'node/881234001', true],
    ['21000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000001', 'Chi nhánh 2: 18 Hoàng Đạo Thúy, Trung Hòa, Cầu Giấy', 21.0065, 105.8021, 'OSM', 'node/881234099', false],
    ['21000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '82 Vũ Trọng Phụng, Thanh Xuân Trung, Thanh Xuân', 20.9994, 105.8081, 'OSM', 'node/881234002', true],
    ['21000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000003', '112 Hoàng Ngân, Trung Hòa, Cầu Giấy', 21.0092, 105.8018, 'OSM', 'node/881234003', true],
    ['21000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000004', '24 Ngõ 116 Nhân Hòa, Nhân Chính, Thanh Xuân', 21.0021, 105.8075, 'OSM', 'node/881234004', true],
    ['21000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000005', '42 Lê Văn Lương, Nhân Chính, Thanh Xuân', 21.0055, 105.8051, 'OSM', 'node/881234005', true],
    ['21000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000006', '95 Ngụy Như Kon Tum, Nhân Chính, Thanh Xuân', 21.0008, 105.8029, 'OSM', 'way/229100112', true]
  ].map(([location_id, restaurant_id, address_text, latitude, longitude, provider, provider_place_id, is_primary]) => ({
    location_id, restaurant_id, address_text, latitude, longitude, provider, provider_place_id, is_primary
  })),
  menuItems: [
    ['30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Phở bò chín'],
    ['30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'Phở bò tái'],
    ['30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', 'Phở tái nạm gầu'],
    ['30000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', 'Phở bò đặc biệt'],
    ['30000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', 'Quẩy giòn (đĩa)'],
    ['30000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000001', 'Trứng gà ta chần'],
    ['30000000-0000-4000-8000-000000000021', '20000000-0000-4000-8000-000000000002', 'Phở bò tái chín'],
    ['30000000-0000-4000-8000-000000000022', '20000000-0000-4000-8000-000000000002', 'Cơm rang dưa bò'],
    ['30000000-0000-4000-8000-000000000023', '20000000-0000-4000-8000-000000000002', 'Phở bò bắp trần'],
    ['30000000-0000-4000-8000-000000000031', '20000000-0000-4000-8000-000000000003', 'Phở bò chín'],
    ['30000000-0000-4000-8000-000000000032', '20000000-0000-4000-8000-000000000003', 'Phở bò tái đập tỏi'],
    ['30000000-0000-4000-8000-000000000033', '20000000-0000-4000-8000-000000000003', 'Phở tái gầu'],
    ['30000000-0000-4000-8000-000000000041', '20000000-0000-4000-8000-000000000004', 'Bún riêu cua đậu'],
    ['30000000-0000-4000-8000-000000000042', '20000000-0000-4000-8000-000000000004', 'Bún riêu bò giò'],
    ['30000000-0000-4000-8000-000000000043', '20000000-0000-4000-8000-000000000004', 'Trà đào cam sả'],
    ['30000000-0000-4000-8000-000000000051', '20000000-0000-4000-8000-000000000005', 'Bánh mì pate trứng'],
    ['30000000-0000-4000-8000-000000000052', '20000000-0000-4000-8000-000000000005', 'Bánh mì pate xá xíu'],
    ['30000000-0000-4000-8000-000000000053', '20000000-0000-4000-8000-000000000005', 'Cà phê sữa đá'],
    ['30000000-0000-4000-8000-000000000054', '20000000-0000-4000-8000-000000000005', 'Combo Bánh mì + Cà phê sữa'],
    ['30000000-0000-4000-8000-000000000061', '20000000-0000-4000-8000-000000000006', 'Phở bò chín nạm'],
    ['30000000-0000-4000-8000-000000000062', '20000000-0000-4000-8000-000000000006', 'Phở bò tái lăn']
  ].map(([menu_item_id, restaurant_id, name]) => ({
    menu_item_id, restaurant_id, name, name_normalized: normalizeText(name), description: name, status: 'ACTIVE'
  })),
  priceAssertions: [
    ['40000000-0000-4000-8000-000000000000', '30000000-0000-4000-8000-000000000001', 40000, 40000, false],
    ['40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 45000, 45000, true],
    ['40000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000002', 50000, 50000, true],
    ['40000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000003', 55000, 55000, true],
    ['40000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000004', 65000, 65000, true],
    ['40000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000005', 5000, 5000, true],
    ['40000000-0000-4000-8000-000000000021', '30000000-0000-4000-8000-000000000021', 40000, 40000, true],
    ['40000000-0000-4000-8000-000000000022', '30000000-0000-4000-8000-000000000022', 45000, 45000, true],
    ['40000000-0000-4000-8000-000000000023', '30000000-0000-4000-8000-000000000023', 50000, 55000, true],
    ['40000000-0000-4000-8000-000000000030', '30000000-0000-4000-8000-000000000031', 30000, 30000, false],
    ['40000000-0000-4000-8000-000000000031', '30000000-0000-4000-8000-000000000031', 35000, 35000, true],
    ['40000000-0000-4000-8000-000000000032', '30000000-0000-4000-8000-000000000032', 40000, 40000, true],
    ['40000000-0000-4000-8000-000000000033', '30000000-0000-4000-8000-000000000033', 50000, 50000, true],
    ['40000000-0000-4000-8000-000000000041', '30000000-0000-4000-8000-000000000041', 35000, 35000, true],
    ['40000000-0000-4000-8000-000000000042', '30000000-0000-4000-8000-000000000042', 45000, 50000, true],
    ['40000000-0000-4000-8000-000000000043', '30000000-0000-4000-8000-000000000043', 10000, 10000, true],
    ['40000000-0000-4000-8000-000000000051', '30000000-0000-4000-8000-000000000051', 20000, 20000, true],
    ['40000000-0000-4000-8000-000000000052', '30000000-0000-4000-8000-000000000052', 25000, 25000, true],
    ['40000000-0000-4000-8000-000000000053', '30000000-0000-4000-8000-000000000053', 20000, 20000, true],
    ['40000000-0000-4000-8000-000000000054', '30000000-0000-4000-8000-000000000054', 35000, 35000, true],
    ['40000000-0000-4000-8000-000000000061', '30000000-0000-4000-8000-000000000061', 45000, 45000, true],
    ['40000000-0000-4000-8000-000000000062', '30000000-0000-4000-8000-000000000062', 50000, 60000, true]
  ].map(([price_assertion_id, menu_item_id, min_price, max_price, is_current]) => ({
    price_assertion_id, menu_item_id, min_price, max_price, currency: 'VND',
    is_current, source_type: 'MENU_PHOTO', source_reference: null, created_at: '2024-01-15T07:30:00.000Z'
  }))
});

/**
 * SOA HTTP Client sang restaurant-search-service (Port 4003) qua /api/internal/v1/*.
 * Tuân thủ ERD.md mục 3 & SOA_ARCHITECTURE.md mục 2: feedback-review-service không ghi trực tiếp vào bảng của Catalog.
 */
function openCatalogClient({
  baseUrl,
  internalToken,
  fallback = process.env.UPSTREAM_FALLBACK || 'auto'
} = {}) {
  const local = SEED_CATALOG();

  function getBaseUrl() {
    return (baseUrl || process.env.CATALOG_SERVICE_URL || process.env.RESTAURANT_SEARCH_SERVICE_URL ||
      `http://localhost:${Number(process.env.RESTAURANT_SEARCH_PORT) || 4003}`).replace(/\/+$/, '');
  }

  function getSecret() {
    return String(internalToken ?? process.env.INTERNAL_API_TOKEN ?? '').trim();
  }

  async function callUpstream(method, pathname, body, { verifyOwnership = false, reviewer } = {}) {
    if (fallback === 'mock') return { useLocal: true };
    const secret = getSecret();
    const canFallback = fallback !== 'none' && !((verifyOwnership || reviewer) && secret);
    if (!secret && fallback !== 'none') return { useLocal: true };

    try {
      const res = await fetch(`${getBaseUrl()}${pathname}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(secret ? { 'X-Internal-Token': secret } : {}),
          ...(reviewer && { 'X-Report-Reviewer-Id': reviewer.user_id, 'X-Report-Reviewer-Role': reviewer.role }),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(5000)
      });
      const payload = await res.json().catch(() => ({}));
      if (res.status === 404 && method === 'GET') return { useLocal: false, data: null };
      if (res.status === 503 && payload?.code === 'INTERNAL_API_DISABLED' && canFallback) {
        return { useLocal: true };
      }
      if (res.ok) return { useLocal: false, data: payload.data !== undefined ? payload.data : payload };
      throw { status: res.status, publicMessage: payload.error || `Catalog service HTTP ${res.status}` };
    } catch (err) {
      if (err.status) throw err;
      if (!canFallback || !isNetworkError(err)) {
        throw { status: 503, publicMessage: 'Không kết nối được restaurant-search-service (4003).' };
      }
      return { useLocal: true };
    }
  }

  function localRestaurant(idOrSlug) {
    const rest = local.restaurants.find((r) => r.restaurant_id === idOrSlug || r.slug === idOrSlug);
    if (!rest) return null;
    const locations = local.locations.filter((l) => l.restaurant_id === rest.restaurant_id);
    const primaryLocation = locations.find((l) => l.is_primary) || locations[0] || null;
    return { ...rest, locations: locations.map((l) => ({ ...l })), primaryLocation: primaryLocation && { ...primaryLocation } };
  }

  function localSetPrice(menuItemId, { minPrice, maxPrice = minPrice, currency = 'VND', sourceType, sourceReference, effectiveAt }) {
    const prev = local.priceAssertions.find((a) => a.menu_item_id === menuItemId && a.is_current) || null;
    for (const a of local.priceAssertions) {
      if (a.menu_item_id === menuItemId && a.is_current) a.is_current = false;
    }
    const created = {
      price_assertion_id: randomUUID(),
      menu_item_id: menuItemId,
      min_price: Number(minPrice),
      max_price: Number(maxPrice),
      currency,
      is_current: true,
      source_type: sourceType,
      source_reference: sourceReference,
      created_at: effectiveAt
    };
    local.priceAssertions.unshift(created);
    return { assertion: { ...created }, previousCurrent: prev ? { ...prev, is_current: false } : null };
  }

  function localUpsertLocation(restaurantId, location, existing = null) {
    if (!location?.address_text || !hasCoords(location.latitude, location.longitude)) {
      throw { status: 400, publicMessage: 'Hãy chọn địa chỉ Goong hoặc nhập đủ vĩ độ và kinh độ đã kiểm tra trước khi duyệt.' };
    }
    if (location.provider_place_id && local.locations.some((row) =>
      row.location_id !== existing?.location_id &&
      row.provider === location.provider &&
      row.provider_place_id === location.provider_place_id
    )) {
      throw { status: 409, publicMessage: 'Mã địa điểm này đã có trong danh mục quán. Hãy kiểm tra quán hoặc chi nhánh trùng.' };
    }
    for (const row of local.locations) {
      if (row.restaurant_id === restaurantId && row.location_id !== existing?.location_id) row.is_primary = false;
    }
    const next = {
      location_id: existing?.location_id || randomUUID(),
      restaurant_id: restaurantId,
      address_text: String(location.address_text).trim(),
      latitude: Number(location.latitude),
      longitude: Number(location.longitude),
      provider: location.provider || 'MANUAL',
      provider_place_id: location.provider_place_id ?? null,
      commune: location.commune ?? null,
      province: location.province ?? null,
      deprecated_address_text: location.deprecated_address_text ?? null,
      geocoded_at: location.geocoded_at ?? null,
      is_primary: true
    };
    if (existing) Object.assign(existing, next);
    else local.locations.push(next);
    return { ...next };
  }

  function localVerifyRestaurant(restaurantId, adminUserId, nowIso) {
    const rest = local.restaurants.find((r) => r.restaurant_id === restaurantId);
    if (!rest) return { restaurant: null, verificationBefore: null };
    const verificationBefore = { verified_at: rest.verified_at || null, verified_by: rest.verified_by || null };
    rest.verified_at = nowIso;
    rest.verified_by = adminUserId;
    return { restaurant: { ...rest }, verificationBefore };
  }

  return {
    async getRestaurantOwners(restaurantIds) {
      const ids = [...new Set(restaurantIds)];
      const owners = new Map();
      for (let offset = 0; offset < ids.length; offset += 80) {
        const batch = ids.slice(offset, offset + 80);
        const query = new URLSearchParams(batch.map((id) => ['id', id]));
        const result = await callUpstream('GET', `/api/internal/v1/restaurant-owners?${query}`, undefined, { verifyOwnership: true });
        const rows = result.useLocal ? batch.map(localRestaurant).filter(Boolean) : result.data;
        if (!Array.isArray(rows)) throw { status: 503, publicMessage: 'Chưa tra cứu được chủ quán.' };
        for (const row of rows) owners.set(row.restaurant_id, row.owner_user_id ?? null);
      }
      return owners;
    },

    async applyOperationalReport(restaurantId, fields, reviewer) {
      const result = await callUpstream('PATCH', `/api/internal/v1/restaurants/${encodeURIComponent(restaurantId)}/operational-info`,
        fields, { reviewer });
      if (!result.useLocal) return result.data;
      const row = local.restaurants.find((entry) => entry.restaurant_id === restaurantId);
      if (!row) throw { status: 404, publicMessage: 'Không tìm thấy quán ăn.' };
      const snapshot = () => ({ has_parking: row.has_parking ?? null, hours: row.hours ?? [] });
      const before = snapshot();
      Object.assign(row, fields);
      return { before, after: snapshot() };
    },

    async getRestaurant(idOrSlug, { verifyOwnership = false } = {}) {
      const requireCatalog = verifyOwnership && fallback !== 'mock' && (fallback === 'none' || getSecret());
      if (!ID_PATTERN.test(String(idOrSlug || ''))) return requireCatalog ? null : localRestaurant(idOrSlug);
      const res = await callUpstream('GET', `/api/internal/v1/restaurants/${encodeURIComponent(idOrSlug)}`, undefined, { verifyOwnership });
      if (res.useLocal) return localRestaurant(idOrSlug);
      if (!res.data) return requireCatalog ? null : localRestaurant(idOrSlug);
      const primaryLocation = res.data.primary_location ||
        res.data.locations?.find((l) => l.is_primary) ||
        res.data.locations?.[0] || null;
      return { ...res.data, primaryLocation };
    },

    async getMenuItemWithPrice(menuItemId) {
      if (!ID_PATTERN.test(String(menuItemId || ''))) return null;
      const res = await callUpstream('GET', `/api/internal/v1/menu-items/${encodeURIComponent(menuItemId)}`);
      if (!res.useLocal) {
        if (!res.data) return null;
        return {
          menuItem: res.data,
          currentAssertion: res.data.current_price || null,
          assertionHistory: res.data.price_history || [],
          restaurant: res.data.restaurant || null
        };
      }
      const menuItem = local.menuItems.find((m) => m.menu_item_id === menuItemId);
      if (!menuItem) return null;
      const history = local.priceAssertions.filter((a) => a.menu_item_id === menuItemId);
      return {
        menuItem: { ...menuItem },
        currentAssertion: history.find((a) => a.is_current) || null,
        assertionHistory: history.map((a) => ({ ...a })),
        restaurant: localRestaurant(menuItem.restaurant_id)
      };
    },

    async getPriceAssertion(assertionId, menuItemId = null) {
      if (menuItemId) {
        const bundle = await this.getMenuItemWithPrice(menuItemId);
        return bundle?.assertionHistory?.find((a) => a.price_assertion_id === assertionId) || null;
      }
      return local.priceAssertions.find((a) => a.price_assertion_id === assertionId) || null;
    },

    async batchLookup({ restaurantIds = [], menuItemIds = [], priceAssertionIds = [] }) {
      const uniqueMenuIds = [...new Set(menuItemIds.filter(Boolean))];
      const restIdsToFetch = new Set(restaurantIds.filter(Boolean));
      const wantedAssertions = new Set(priceAssertionIds.filter(Boolean));

      const menuItems = new Map();
      const currentPrices = new Map();
      const priceAssertions = new Map();
      const restaurants = new Map();

      const itemBundles = await Promise.all(uniqueMenuIds.map((id) => this.getMenuItemWithPrice(id).catch(() => null)));
      for (const bundle of itemBundles) {
        if (!bundle?.menuItem) continue;
        const item = bundle.menuItem;
        menuItems.set(item.menu_item_id, item);
        if (item.restaurant_id) restIdsToFetch.add(item.restaurant_id);
        if (bundle.currentAssertion) currentPrices.set(item.menu_item_id, bundle.currentAssertion);
        for (const pa of bundle.assertionHistory || []) {
          if (wantedAssertions.has(pa.price_assertion_id)) priceAssertions.set(pa.price_assertion_id, pa);
        }
      }

      const restList = await Promise.all([...restIdsToFetch].map((id) => this.getRestaurant(id).catch(() => null)));
      for (const r of restList) {
        if (r?.restaurant_id) restaurants.set(r.restaurant_id, r);
      }

      for (const id of wantedAssertions) {
        if (!priceAssertions.has(id)) {
          const pa = local.priceAssertions.find((a) => a.price_assertion_id === id);
          if (pa) priceAssertions.set(id, { ...pa });
        }
      }

      return { restaurants, menuItems, currentPrices, priceAssertions };
    },

    async applyApprovedPrice({
      menuItemId, minPrice, maxPrice, currency = 'VND',
      sourceType = 'PRICE_REPORT', sourceReference, referencedPriceAssertionId,
      adminUserId, effectiveAt, reviewer
    }) {
      const res = await callUpstream('POST', `/api/internal/v1/menu-items/${encodeURIComponent(menuItemId)}/prices`, {
        min_price: Number(minPrice),
        max_price: Number(maxPrice ?? minPrice),
        source_type: sourceType,
        source_reference: sourceReference ?? null,
        ...(referencedPriceAssertionId ? { referenced_price_assertion_id: referencedPriceAssertionId } : {}),
        acted_by: adminUserId
      }, { reviewer });
      if (!res.useLocal) {
        return {
          assertion: res.data.price,
          previousCurrent: res.data.before?.current_price || null,
          restaurant: res.data.restaurant || null,
          verificationBefore: null
        };
      }
      const item = local.menuItems.find((m) => m.menu_item_id === menuItemId);
      if (!item) throw { status: 404, publicMessage: 'Không tìm thấy món ăn.' };
      return {
        ...localSetPrice(menuItemId, { minPrice, maxPrice, currency, sourceType, sourceReference, effectiveAt }),
        ...localVerifyRestaurant(item.restaurant_id, adminUserId, effectiveAt)
      };
    },

    async clearMenuItemPrice({ menuItemId, adminUserId, effectiveAt, reviewer }) {
      const res = await callUpstream('POST', `/api/internal/v1/menu-items/${encodeURIComponent(menuItemId)}/prices/withdraw`, {
        acted_by: adminUserId
      }, { reviewer });
      if (!res.useLocal) {
        return {
          previousCurrent: res.data.before?.current_price || null,
          restaurant: res.data.restaurant || null
        };
      }
      const item = local.menuItems.find((m) => m.menu_item_id === menuItemId);
      if (!item) throw { status: 404, publicMessage: 'Không tìm thấy món ăn.' };
      const previousCurrent = local.priceAssertions.find((a) => a.menu_item_id === menuItemId && a.is_current) || null;
      for (const a of local.priceAssertions) {
        if (a.menu_item_id === menuItemId && a.is_current) a.is_current = false;
      }
      return {
        previousCurrent: previousCurrent && { ...previousCurrent },
        ...localVerifyRestaurant(item.restaurant_id, adminUserId, effectiveAt)
      };
    },

    async createRestaurantFromContribution({
      name, description, phone, openUntil, location,
      dishName, dishPrice, contributionId, evidenceUri, adminUserId, occurredAt
    }) {
      const menuItems = dishName
        ? [{
            name: dishName,
            description: 'Món chính của quán',
            ...(dishPrice !== null && dishPrice !== undefined
              ? { price: { min_price: Number(dishPrice), max_price: Number(dishPrice) } }
              : {})
          }]
        : [];

      const res = await callUpstream('POST', '/api/internal/v1/restaurants', {
        name,
        description: description ?? null,
        phone: phone ?? null,
        visibility_status: 'PUBLISHED',
        source_type: 'COMMUNITY',
        source_ref: contributionId ?? null,
        location: cleanLocationPayload(location),
        menu_items: menuItems,
        acted_by: adminUserId
      });
      if (!res.useLocal) {
        const after = res.data.after;
        const savedLoc = after.locations?.find((l) => l.is_primary) || after.locations?.[0] || null;
        const savedItem = after.menu_items?.[0] || null;
        return {
          restaurant: after,
          location: savedLoc,
          menuItem: savedItem,
          priceAssertion: savedItem?.current_price || null
        };
      }

      const restaurantId = randomUUID();
      const savedLoc = localUpsertLocation(restaurantId, location);
      const restaurant = {
        restaurant_id: restaurantId,
        slug: `contrib-${restaurantId.slice(0, 8)}`,
        name,
        description,
        phone,
        visibility_status: 'PUBLISHED',
        verified_at: occurredAt,
        verified_by: adminUserId,
        source_type: 'COMMUNITY',
        open_until: openUntil || '21:00'
      };
      local.restaurants.push(restaurant);
      let menuItem = null;
      let priceAssertion = null;
      if (dishName) {
        menuItem = {
          menu_item_id: randomUUID(),
          restaurant_id: restaurantId,
          name: dishName,
          name_normalized: normalizeText(dishName),
          description: 'Món chính của quán',
          status: 'ACTIVE'
        };
        local.menuItems.push(menuItem);
        if (dishPrice !== null && dishPrice !== undefined) {
          priceAssertion = localSetPrice(menuItem.menu_item_id, {
            minPrice: dishPrice, maxPrice: dishPrice, sourceType: 'COMMUNITY_CONTRIBUTION',
            sourceReference: evidenceUri || `contribution:${contributionId}`, effectiveAt: occurredAt
          }).assertion;
        }
      }
      return { restaurant, location: savedLoc, menuItem, priceAssertion };
    },

    async applyRestaurantCorrection({
      restaurantId, name, description, phone,
      location, locationChanged, adminUserId, occurredAt, reviewer
    }) {
      const probe = await callUpstream('GET', `/api/internal/v1/restaurants/${encodeURIComponent(restaurantId)}`);
      if (!probe.useLocal) {
        if (!probe.data) throw { status: 404, publicMessage: 'Không tìm thấy quán ăn.' };
        const existing = probe.data;
        const primaryLoc = existing.locations?.find((l) => l.is_primary) || existing.locations?.[0] || null;
        const before = {
          name: existing.name,
          phone: existing.phone,
          verified_at: existing.verified_at,
          location: primaryLoc && { ...primaryLoc }
        };

        let latest = existing;
        const patchFields = {
          ...(name ? { name } : {}),
          ...(description ? { description } : {}),
          ...(phone ? { phone } : {})
        };
        if (Object.keys(patchFields).length > 0) {
          const patchRes = await callUpstream('PATCH', `/api/internal/v1/restaurants/${encodeURIComponent(restaurantId)}`, {
            ...patchFields,
            acted_by: adminUserId
          }, { reviewer });
          latest = patchRes.data.after;
        }

        let updatedLoc = primaryLoc;
        if (locationChanged && location) {
          const locBody = { ...cleanLocationPayload(location), acted_by: adminUserId };
          const locRes = primaryLoc
            ? await callUpstream(
                'PATCH',
                `/api/internal/v1/restaurants/${encodeURIComponent(restaurantId)}/locations/${encodeURIComponent(primaryLoc.location_id)}`,
                locBody, { reviewer }
              )
            : await callUpstream(
                'POST',
                `/api/internal/v1/restaurants/${encodeURIComponent(restaurantId)}/locations`,
                { ...locBody, is_primary: true }, { reviewer }
              );
          latest = locRes.data.after;
          updatedLoc = locRes.data.location || latest.locations?.find((l) => l.is_primary) || null;
        }

        if (Object.keys(patchFields).length === 0 && !(locationChanged && location)) {
          const verifyRes = await callUpstream('POST', `/api/internal/v1/restaurants/${encodeURIComponent(restaurantId)}/verify`, {
            acted_by: adminUserId
          }, { reviewer });
          latest = { ...latest, ...verifyRes.data.after };
        }

        return { before, restaurant: latest, location: updatedLoc };
      }

      const target = local.restaurants.find((r) => r.restaurant_id === restaurantId);
      if (!target) throw { status: 404, publicMessage: 'Không tìm thấy quán ăn.' };
      const primaryLoc = local.locations.find((l) => l.restaurant_id === restaurantId && l.is_primary) || null;
      const before = { name: target.name, phone: target.phone, verified_at: target.verified_at, location: primaryLoc && { ...primaryLoc } };
      const updatedLoc = locationChanged && location ? localUpsertLocation(restaurantId, location, primaryLoc) : primaryLoc;
      if (name) target.name = name;
      if (phone) target.phone = phone;
      target.verified_at = occurredAt;
      target.verified_by = adminUserId;
      return { before, restaurant: { ...target }, location: updatedLoc };
    },

    async applyMenuCorrection({
      restaurantId, lookupDishName, dishName, dishDescription, dishPrice,
      contributionId, evidenceUri, adminUserId, occurredAt, reviewer
    }) {
      const probe = await callUpstream('GET', `/api/internal/v1/restaurants/${encodeURIComponent(restaurantId)}`);
      if (!probe.useLocal) {
        if (!probe.data) throw { status: 404, publicMessage: 'Không tìm thấy quán ăn.' };
        const needle = normalizeText(lookupDishName || dishName);
        const existingItem = needle
          ? (probe.data.menu_items || []).find((m) => m.status === 'ACTIVE' && normalizeText(m.name) === needle)
          : null;

        if (!existingItem && dishName) {
          const createRes = await callUpstream('POST', `/api/internal/v1/restaurants/${encodeURIComponent(restaurantId)}/menu-items`, {
            name: dishName,
            description: dishDescription || null,
            status: 'ACTIVE',
            ...(dishPrice !== null && dishPrice !== undefined
              ? { price: { min_price: Number(dishPrice), max_price: Number(dishPrice) } }
              : {}),
            source_type: 'CONTRIBUTION',
            source_reference: contributionId ?? null,
            acted_by: adminUserId
          }, { reviewer });
          const createdItem = createRes.data.menu_item;
          return {
            menuAction: 'CREATE_MENU_ITEM_FROM_CONTRIBUTION',
            beforeItem: null,
            menuItem: createdItem,
            priceAssertion: createdItem?.current_price || null,
            previousPriceAssertion: null,
            restaurant: createRes.data.restaurant || null
          };
        }

        if (existingItem) {
          const beforeItem = { name: existingItem.name, description: existingItem.description };
          let updatedMenuItem = existingItem;
          let updatedRestaurant = null;

          const itemPatch = {
            ...(dishName && dishName !== existingItem.name ? { name: dishName } : {}),
            ...(dishDescription ? { description: dishDescription } : {})
          };
          if (Object.keys(itemPatch).length > 0) {
            const patchRes = await callUpstream('PATCH', `/api/internal/v1/menu-items/${encodeURIComponent(existingItem.menu_item_id)}`, {
              ...itemPatch,
              acted_by: adminUserId
            }, { reviewer });
            updatedMenuItem = patchRes.data.menu_item;
            updatedRestaurant = patchRes.data.restaurant;
          }

          let priceData = null;
          if (dishPrice !== null && dishPrice !== undefined) {
            const priceRes = await callUpstream('POST', `/api/internal/v1/menu-items/${encodeURIComponent(existingItem.menu_item_id)}/prices`, {
              min_price: Number(dishPrice),
              max_price: Number(dishPrice),
              source_type: 'CONTRIBUTION',
              source_reference: contributionId ?? null,
              acted_by: adminUserId
            }, { reviewer });
            priceData = priceRes.data;
            updatedMenuItem = priceData.menu_item || updatedMenuItem;
            updatedRestaurant = priceData.restaurant || updatedRestaurant;
          }

          return {
            menuAction: 'UPDATE_MENU_ITEM_FROM_CONTRIBUTION',
            beforeItem,
            menuItem: updatedMenuItem,
            priceAssertion: priceData?.price || null,
            previousPriceAssertion: priceData?.before?.current_price || null,
            restaurant: updatedRestaurant
          };
        }

        return { menuAction: null, beforeItem: null, menuItem: null, priceAssertion: null, previousPriceAssertion: null, restaurant: null };
      }

      const needle = normalizeText(lookupDishName || dishName);
      let item = needle ? local.menuItems.find((m) => m.restaurant_id === restaurantId && normalizeText(m.name) === needle) : null;
      let menuAction = null;
      let beforeItem = null;
      if (!item && dishName) {
        item = {
          menu_item_id: randomUUID(),
          restaurant_id: restaurantId,
          name: dishName,
          name_normalized: normalizeText(dishName),
          description: dishDescription || 'Món được Admin xác minh từ đóng góp cộng đồng',
          status: 'ACTIVE'
        };
        local.menuItems.push(item);
        menuAction = 'CREATE_MENU_ITEM_FROM_CONTRIBUTION';
      } else if (item) {
        beforeItem = { name: item.name, description: item.description };
        if (dishName) { item.name = dishName; item.name_normalized = normalizeText(dishName); }
        if (dishDescription) item.description = dishDescription;
        menuAction = 'UPDATE_MENU_ITEM_FROM_CONTRIBUTION';
      }
      const priceRes = item && dishPrice !== null && dishPrice !== undefined
        ? localSetPrice(item.menu_item_id, {
            minPrice: dishPrice, maxPrice: dishPrice, sourceType: 'COMMUNITY_CONTRIBUTION',
            sourceReference: evidenceUri || `contribution:${contributionId}`, effectiveAt: occurredAt
          })
        : null;
      return {
        menuAction,
        beforeItem,
        menuItem: item && { ...item },
        priceAssertion: priceRes?.assertion || null,
        previousPriceAssertion: priceRes?.previousCurrent || null,
        ...localVerifyRestaurant(restaurantId, adminUserId, occurredAt)
      };
    },

    async closeRestaurant({ restaurantId, adminUserId }) {
      const res = await callUpstream('POST', `/api/internal/v1/restaurants/${encodeURIComponent(restaurantId)}/status`, {
        visibility_status: 'CLOSED',
        acted_by: adminUserId
      });
      if (!res.useLocal) {
        return { before: res.data.before, restaurant: res.data.after };
      }
      const target = local.restaurants.find((r) => r.restaurant_id === restaurantId);
      if (!target) throw { status: 404, publicMessage: 'Không tìm thấy quán ăn.' };
      const before = { visibility_status: target.visibility_status, verified_at: target.verified_at };
      target.visibility_status = 'CLOSED';
      return { before, restaurant: { ...target } };
    }
  };
}

module.exports = { openCatalogClient, hasCoords, normalizeText };
