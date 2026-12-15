import { getUserPreferences, getDietaryCatalog } from '../state.js';
import { emitServiceTrace, requestData } from './http.js';

const SPEED_KMH = { WALKING: 4.8, MOTORBIKE: 24, CAR: 20, FLEXIBLE: 22 };

function hydrateOperationalInfo(row) {
  return {
    visitIntentCount: row.visit_intent_count ?? 0,
    ownerDisplayName: row.owner_display_name ?? null,
    hasParking: row.has_parking ?? null,
    capacity: row.capacity ?? null,
    temporaryClosureUntil: row.temp_closed_until ?? null,
    temporaryClosureReason: row.temp_closed_reason ?? null,
    openingStatus: row.opening_status ?? 'UNKNOWN',
    openUntil: row.openUntil ?? null,
    nextOpenTime: row.next_open_time ?? null,
    hours: row.hours ?? []
  };
}

function mapMatchedMenuItem(item, restaurantId) {
  const minPrice = Number(item.min_price);
  const maxPrice = Number(item.max_price ?? item.min_price);
  const baseAssertion = {
    price_assertion_id: item.price_assertion_id || null,
    menu_item_id: item.menu_item_id,
    min_price: minPrice,
    max_price: maxPrice,
    currency: 'VND',
    is_current: true,
    created_at: item.price_updated_at || null
  };
  return {
    id: item.menu_item_id,
    menu_item_id: item.menu_item_id,
    restaurant_id: restaurantId,
    name: item.name,
    description: item.description || item.name,
    status: 'ACTIVE',
    diet_tags: [],
    hasPrice: true,
    minPrice,
    maxPrice,
    price: minPrice,
    currency: 'VND',
    currentAssertion: baseAssertion,
    assertionHistory: [baseAssertion],
    reports: []
  };
}

function hydrateFromSuggestionRow(s, criteria) {
  const prefs = getUserPreferences();
  const transportMode = prefs.transport_mode || 'MOTORBIKE';
  const id = s.restaurant_id || s.id;
  const loc = s.location || {
    location_id: `goong-${id}`,
    address_text: s.address || 'Chưa rõ địa chỉ',
    latitude: Number(s.latitude),
    longitude: Number(s.longitude)
  };
  const distanceKm = Number(s.distance_km ?? s.distanceKm ?? 0);
  const speed = SPEED_KMH[transportMode] || SPEED_KMH.MOTORBIKE;
  const travelMinutes = s.route?.duration_s
    ? Math.ceil(s.route.duration_s / 60)
    : Math.max(2, Math.round((distanceKm * 1.35 / speed) * 60 + 2));

  const dishLabel = criteria?.dish || 'Món ăn';

  return {
    id,
    restaurant_id: id,
    slug: id,
    name: s.name,
    description: 'Địa điểm tìm thấy qua Goong Maps trong bán kính của bạn.',
    phone: null,
    visibility_status: 'PENDING',
    isDiscoverySuggestion: true,
    isVerified: false,
    verificationLabel: s.verification_label || 'Chưa xác nhận món và giá',
    verifiedAt: null,
    verifiedBy: null,
    source_type: 'GOONG',
    cuisines: [{ cuisine_id: 'goong-0', name: dishLabel }],
    categoryLabel: `Quán ${dishLabel} · Goong`,
    dishKeywords: [dishLabel],
    primaryLocation: loc,
    nearestLocation: loc,
    locations: [loc],
    address: loc.address_text || 'Chưa rõ địa chỉ',
    latitude: loc.latitude ?? null,
    longitude: loc.longitude ?? null,
    distanceKm,
    routeDistanceKm: s.route?.distance_m ? s.route.distance_m / 1000 : undefined,
    travelMinutes,
    transportMode,
    searchAnchor: criteria?.anchor || null,
    ...hydrateOperationalInfo(s),
    hasPrice: false,
    minPrice: null,
    maxPrice: null,
    effectiveMinPrice: null,
    effectiveMaxPrice: null,
    leftoverAmount: null,
    partyTotalEstimate: null,
    rating: 0,
    reviewCount: 0,
    featuredReview: {
      quote: `Địa điểm tìm thấy tự động từ Goong Maps quanh khu vực của bạn — thực đơn và mức giá món "${dishLabel}" đang chờ xác minh.`,
      rating: null,
      date: 'Goong Maps',
      author: 'Chưa xác nhận món & giá'
    },
    matchedMenu: [],
    menu: [],
    reviews: []
  };
}

function hydrateFromSearchRow(row, criteria) {
  const prefs = getUserPreferences();
  const transportMode = prefs.transport_mode || 'MOTORBIKE';
  const restaurantId = row.restaurant_id;

  const matchedMenu = (row.matched_items || []).map((item) => mapMatchedMenuItem(item, restaurantId));
  const distanceKm = Number(row.distance_km ?? 0);
  const speed = SPEED_KMH[transportMode] || SPEED_KMH.MOTORBIKE;
  const travelMinutes = row.route?.duration_s
    ? Math.ceil(row.route.duration_s / 60)
    : Math.max(2, Math.round((distanceKm * 1.35 / speed) * 60 + 2));

  const rating = row.rating ?? 0;
  const reviewCount = row.review_count ?? 0;

  return {
    id: restaurantId,
    restaurant_id: restaurantId,
    slug: restaurantId,
    name: row.name,
    description: row.description ?? '',
    phone: row.phone ?? null,
    visibility_status: 'PUBLISHED',
    isDiscoverySuggestion: false,
    isVerified: Boolean(row.verified),
    verifiedAt: row.verified_at || null,
    verifiedBy: null,
    source_type: 'CATALOG',
    cuisines: (row.cuisines || []).map((name, i) => ({ cuisine_id: `c-${i}`, name })),
    categoryLabel: (row.cuisines || []).join(' · ') || 'Quán ăn sáng',
    dishKeywords: matchedMenu.map((item) => item.name),
    primaryLocation: row.location,
    nearestLocation: row.location,
    locations: row.location ? [row.location] : [],
    address: row.location?.address_text || 'Chưa rõ địa chỉ',
    latitude: row.location?.latitude ?? null,
    longitude: row.location?.longitude ?? null,
    distanceKm,
    routeDistanceKm: row.route?.distance_m ? row.route.distance_m / 1000 : undefined,
    travelMinutes,
    transportMode,
    searchAnchor: criteria.anchor,
    ...hydrateOperationalInfo(row),
    hasPrice: true,
    minPrice: row.starting_price,
    maxPrice: row.starting_max_price,
    effectiveMinPrice: row.starting_price,
    effectiveMaxPrice: row.starting_max_price,
    leftoverAmount: row.leftover,
    partyTotalEstimate: row.starting_price * (criteria.partySize || 1),
    rating,
    reviewCount,
    featuredReview: null,
    matchedMenu,
    menu: [],
    reviews: []
  };
}

function containsAnyKeyword(text, keywords) {
  const hay = ` ${String(text || '').toLowerCase()} `;
  return keywords.some((kw) => hay.includes(` ${kw.toLowerCase()} `) || hay.includes(kw.toLowerCase()));
}

const MEAT_KEYWORDS = ['thịt bò', 'bò', 'thịt lợn', 'heo', 'xá xíu', 'sườn', 'giò', 'chả', 'gà', 'cua', 'tôm', 'cá', 'mực', 'ốc', 'pate', 'lòng', 'tiết', 'dồi', 'gan'];
const VEG_FRIENDLY_KEYWORDS = ['chay', 'đậu', 'nấm', 'rau', 'cà phê', 'trà', 'sữa', 'nước ép', 'sinh tố'];

export function applyPreferencesToPlaces(catalogPlaces, suggestionPlaces, criteria) {
  const prefs = getUserPreferences();
  const catalog = getDietaryCatalog();
  const queryText = String(criteria?.dish || '').toLowerCase();

  // 1. Tập từ khóa bị chặn theo hạn chế ăn uống (trừ khi câu tìm kiếm gõ rõ từ khóa đó)
  const blockedKeywords = [];
  for (const rId of prefs.restriction_ids || []) {
    const def = catalog.find((r) => r.restriction_id === rId);
    if (!def?.keywords?.length) continue;
    if (containsAnyKeyword(queryText, def.keywords)) continue;
    blockedKeywords.push(...def.keywords);
  }

  // 2. Chế độ Ăn chay (VEGETARIAN) — trừ khi gõ rõ tên món mặn
  const enforceVegetarian = prefs.diet_mode === 'VEGETARIAN' && !containsAnyKeyword(queryText, MEAT_KEYWORDS);

  const isItemAllowed = (item) => {
    if (blockedKeywords.length && containsAnyKeyword(item.name, blockedKeywords)) return false;
    if (enforceVegetarian) {
      if (Array.isArray(item.diet_tags) && item.diet_tags.includes('VEGETARIAN')) return true;
      if (containsAnyKeyword(item.name, MEAT_KEYWORDS)) return false;
      return containsAnyKeyword(item.name, VEG_FRIENDLY_KEYWORDS);
    }
    return true;
  };

  const filteredCatalog = [];
  for (const place of catalogPlaces) {
    if (blockedKeywords.length && containsAnyKeyword(place.name, blockedKeywords) && !place.matchedMenu?.some(isItemAllowed)) {
      continue;
    }
    const nextMatched = (place.matchedMenu || []).filter(isItemAllowed);
    if (!nextMatched.length) continue;
    const cheapest = nextMatched[0];
    filteredCatalog.push({
      ...place,
      matchedMenu: nextMatched,
      menu: (place.menu || []).filter((m) => !blockedKeywords.length || !containsAnyKeyword(m.name, blockedKeywords)),
      effectiveMinPrice: cheapest.minPrice,
      effectiveMaxPrice: cheapest.maxPrice,
      leftoverAmount: Math.round(Number(criteria.budget)) - cheapest.minPrice,
      partyTotalEstimate: cheapest.minPrice * (criteria.partySize || 1)
    });
  }

  const filteredSuggestions = suggestionPlaces.filter((place) => {
    if (blockedKeywords.length && containsAnyKeyword(place.name, blockedKeywords)) return false;
    if (enforceVegetarian && containsAnyKeyword(place.name, MEAT_KEYWORDS)) return false;
    return true;
  });

  // 3. Ưu tiên quán đã lưu yêu thích khi sắp theo "Đề xuất"
  const favSet = new Set(prefs.favorite_restaurant_ids || []);
  if ((criteria?.sortBy || 'recommended') === 'recommended' && favSet.size > 0) {
    filteredCatalog.sort((a, b) => {
      const verDiff = Number(b.isVerified) - Number(a.isVerified);
      if (verDiff !== 0) return verDiff;
      const favDiff = Number(favSet.has(b.restaurant_id)) - Number(favSet.has(a.restaurant_id));
      if (favDiff !== 0) return favDiff;
      return 0;
    });
  }

  return { catalogPlaces: filteredCatalog, suggestionPlaces: filteredSuggestions };
}

export async function searchRestaurantsApi(criteria, signal) {
  const origin = criteria?.anchor;
  if (!criteria?.dish || !origin) return { ok: false, error: 'Chọn điểm tìm kiếm trước khi tìm quán.' };

  const anchor = origin.source === 'GPS'
    ? { source: 'GPS', lat: Number(origin.latitude), lng: Number(origin.longitude) }
    : { source: 'AREA', area_id: String(origin.areaId || '') };

  const response = await requestData('restaurant-search-service', '/api/v1/restaurants/search', {
    method: 'POST',
    body: {
      dish: criteria.dish,
      max_price: Math.round(Number(criteria.budget)),
      radius_km: Number(criteria.radiusKm),
      sort_by: criteria.sortBy || 'recommended',
      offset: criteria.offset ?? 0,
      anchor,
      include_route: false
    },
    signal, timeoutMs: 10000
  });
  if (!response.ok) return response;
  const { results, suggestions, meta, source } = response.data;
  const rawCatalog = results.map((row) => hydrateFromSearchRow(row, criteria));
  const rawSuggestions = suggestions.map((row) => hydrateFromSuggestionRow(row, criteria));
  const { catalogPlaces, suggestionPlaces } = applyPreferencesToPlaces(rawCatalog, rawSuggestions, criteria);
  const combined = [...catalogPlaces, ...suggestionPlaces];

  emitServiceTrace(
    'restaurant-search-service',
    'POST /api/v1/restaurants/search',
    `Nguồn: ${source} · Khớp ${catalogPlaces.length} quán catalog${suggestionPlaces.length ? ` + ${suggestionPlaces.length} quán Goong` : ''}`
  );

  return {
    ok: true,
    data: {
      source,
      totalMatchedCount: catalogPlaces.length,
      suggestionCount: suggestionPlaces.length,
      heroRestaurant: combined[0] || null,
      nearbyOthers: combined.slice(1),
      suggestions: suggestionPlaces,
      searchAnchor: origin,
      discoveryError: meta?.discovery_status === 'UNAVAILABLE' ? 'routing-geo-service · Chưa tải được gợi ý từ Goong.' : null,
      page: { offset: meta?.offset ?? 0, limit: meta?.limit ?? 3, nextOffset: meta?.next_offset ?? null, totalMatched: meta?.total_matched ?? 0 }
    }
  };
}
