/**
 * Main Application State & Event Controller ("Ăn Gì Đây" - ERD-Compatible)
 */

import * as state from './state.js';
import { normalizeDishText } from '../../shared/dishText.mjs';
import { DEFAULT_BUDGET, DEFAULT_RADIUS_KM, GUEST_STORAGE_KEY } from './state.js';
import { emitServiceTrace, onServiceLog } from './api/http.js';
import { fetchWeather } from './api/weather.js';
import { fetchRestaurantList, fetchRestaurantMenu } from './api/catalog.js';
import { fetchSearchAreas, geoPoint, requestGeo } from './api/geo.js';
import { searchRestaurantsApi } from './api/search.js';
import { resolveDish } from './api/nlp.js';
import { requestAuth } from './api/auth.js';
import { mountOwnerPanel } from './components/ownerPanel.js';
import { readHoursInputs } from './components/ownerForms.js';
import { mountVisitControls } from './components/visitControls.js';
import {
  fetchReviewSummaries,
  fetchRestaurantReviews,
  submitReviewApi,
  submitPriceReportApi,
  submitContributionApi
} from './api/feedback.js';
import {
  fetchPreferenceCatalog,
  fetchUserPreferencesApi,
  syncGuestPreferencesApi,
  saveUserPreferencesApi,
  resetUserPreferencesApi,
  addFavoriteRestaurantApi,
  removeFavoriteRestaurantApi
} from './api/preferences.js';
import { bindAddressLookup, getSelectedLocation } from './components/addressLookup.js';
import { syncViewportMaps, mountDirectionsModalMap, fetchDirectionsRoute } from './components/mapView.js';
import {
  renderHomeHero,
  renderConversationStream,
  renderCleanMenuModal,
  renderMenuAndFeedbackModal,
  renderWrongPriceReportModal,
  renderAddRestaurantModal,
  renderPlacesExplorer,
  renderPersonalizationAndErdModal,
  renderAuthModal,
  renderMoreActionsPopover,
  escapeHtml
} from './components/renderers.js';

const appState = {
  step: 'HOME',
  weatherContext: null,
  preferenceCatalogReady: false,
  areas: [],
  areaId: null,
  deviceCoordinates: null,
  deviceAddress: null,
  dish: null,
  budget: DEFAULT_BUDGET,
  radiusKm: DEFAULT_RADIUS_KM,
  partySize: 1,
  viewMode: 'list', // 'list' | 'map'
  sortBy: 'recommended',
  messages: [],
  searchResults: null,
  favorites: new Set(),
  explorerOpen: false,
  explorerMenuId: null,
  erdPreselectedRestaurantId: null,
  erdPreselectedContribType: null
};

// DOM Elements
const appShellEl = document.querySelector('.app-shell');
const placesExplorerEl = document.getElementById('placesExplorer');
const desktopQuery = window.matchMedia('(min-width: 1024px)');
const viewportEl = document.getElementById('appMainViewport');
const searchInputEl = document.getElementById('dockSearchInput');
const btnSubmitSearchEl = document.getElementById('btnSubmitSearch');
const btnNewSearchHeaderEl = document.getElementById('btnNewSearchHeader');
const btnAuthHeaderEl = document.getElementById('btnAuthHeader');
const authHeaderLabelEl = document.getElementById('authHeaderLabel');
const areaSelectEl = document.getElementById('chipLocationSelect');
const dockFullAddressEl = document.getElementById('dockFullAddress');
const btnCurrentLocationEl = document.getElementById('btnCurrentLocation');
const currentLocationButtonLabelEl = document.getElementById('currentLocationButtonLabel');
const locationStatusEl = document.getElementById('locationStatus');
const budgetSelectEl = document.getElementById('chipBudgetSelect');
const radiusSelectEl = document.getElementById('chipRadiusSelect');
const dishInputNoticeEl = document.getElementById('dishInputNotice');
const modalOverlayEl = document.getElementById('appModalOverlay');
const modalSheetEl = document.getElementById('appModalSheet');
const serviceLogBoxEl = document.getElementById('serviceLogBox');

let searchRequest = null;
let userQueryRequest = null;
let locationRevision = 0;
let authVersion = 0;
let authPending = false;
let stopVisitPolling;
let preferenceWritePending = false;
let weatherRequest;
const menuRequests = new WeakMap();

function syncFavoritesFromPreferences() {
  const prefs = state.getUserPreferences();
  appState.favorites = new Set(prefs.favorite_restaurant_ids || []);
}

function getSearchOrigin() {
  if (appState.deviceCoordinates) {
    return { ...appState.deviceCoordinates, source: 'GPS', label: 'vị trí của bạn' };
  }
  const area = appState.areas.find((item) => item.area_id === appState.areaId);
  if (!area) return null;
  return {
    latitude: area.anchor_latitude,
    longitude: area.anchor_longitude,
    source: 'AREA',
    label: area.anchor_address,
    areaId: area.area_id
  };
}

function refreshAreaOptions(liveAreas = null) {
  if (liveAreas) appState.areas = liveAreas;
  if (!appState.areas.some((area) => area.area_id === appState.areaId)) {
    appState.areaId = appState.areas[0]?.area_id ?? null;
  }
  areaSelectEl.replaceChildren(...appState.areas.map((area) =>
    new Option(area.short_label, area.area_id)
  ));
  if (appState.deviceCoordinates) {
    areaSelectEl.add(new Option('Vị trí hiện tại', 'gps'));
  }
  if (!areaSelectEl.options.length) areaSelectEl.add(new Option('Chưa có khu vực', ''));
  areaSelectEl.disabled = !appState.areas.length && !appState.deviceCoordinates;
  areaSelectEl.value = appState.deviceCoordinates ? 'gps' : (appState.areaId ?? '');
}

function refreshSearch({ keepPage = false } = {}) {
  if (appState.step === 'RESULTS' && appState.dish) {
    appState.searchResults = runCurrentSearch(keepPage ? appState.searchResults?.page?.offset ?? 0 : 0);
  }
  renderUI();
}

function showDishInputNotice(message = '') {
  dishInputNoticeEl.textContent = message;
  dishInputNoticeEl.hidden = !message;
  if (message) searchInputEl.setAttribute('aria-invalid', 'true');
  else searchInputEl.removeAttribute('aria-invalid');
}

function enrichResultsAsync(results, origin, controller, isCurrent) {
  const allMatched = [results.heroRestaurant, ...results.nearbyOthers].filter(Boolean);
  const catalogMatched = allMatched.filter((p) => !p.isDiscoverySuggestion);
  if (catalogMatched.length) {
    fetchReviewSummaries(catalogMatched.map((p) => p.restaurant_id), controller.signal).then((res) => {
      if (!isCurrent()) return;
      if (!res.ok) {
        results.reviewError = res.error;
        renderUI();
        return;
      }
      let changed = false;
      for (const place of catalogMatched) {
        const s = res.data?.[place.restaurant_id];
        if (s && s.reviewCount > 0) {
          place.rating = s.rating;
          place.reviewCount = s.reviewCount;
          if (s.featuredReview) place.featuredReview = s.featuredReview;
          changed = true;
        }
      }
      if (changed) renderUI();
    });
  }

  const places = allMatched.filter((place) =>
    place && place.nearestLocation?.location_id && place.transportMode !== 'WALKING'
  ).slice(0, 10);
  if (!places.length || !origin) return;

  const hero = results.heroRestaurant;
  if (hero && hero.nearestLocation?.location_id && hero.transportMode !== 'WALKING') {
    fetchDirectionsRoute(origin, hero).then((route) => {
      if (!isCurrent() || !route) return;
      hero.routeDistanceKm = route.distance_m / 1000;
      hero.travelMinutes = Math.ceil(route.duration_s / 60);
      hero.routeSource = 'DIRECTIONS';
      renderUI();
    }).catch(() => {});
  }

  requestGeo('distance-matrix', {
    origin: geoPoint(origin),
    destinations: places.map(geoPoint).join('|')
  }, controller.signal).then((cells) => {
    if (!isCurrent()) return;
    places.forEach((place, index) => {
      const route = cells[index];
      if (!route || place.routeSource === 'DIRECTIONS') return;
      place.routeDistanceKm = route.distance_m / 1000;
      place.travelMinutes = Math.ceil(route.duration_s / 60);
    });
    renderUI();
  }).catch((error) => {
    if (!isCurrent()) return;
    results.routeError = error.message;
    renderUI();
  });
}

function runCurrentSearch(offset = 0) {
  const origin = getSearchOrigin();
  const criteria = {
    dish: appState.dish,
    budget: appState.budget,
    radiusKm: appState.radiusKm,
    sortBy: appState.sortBy,
    offset,
    partySize: appState.partySize,
    anchor: origin
  };
  const results = {
    loading: true, totalMatchedCount: 0,
    page: { offset },
    heroRestaurant: null, nearbyOthers: [], suggestions: [], searchAnchor: origin
  };
  searchRequest?.abort();
  const controller = new AbortController();
  searchRequest = controller;
  const isCurrent = () => !controller.signal.aborted && appState.searchResults === results && appState.step === 'RESULTS';

  void searchRestaurantsApi(criteria, controller.signal).then((live) => {
    if (!isCurrent()) return;
    results.loading = false;
    if (!live.ok) {
      results.error = live.error;
      closeExplorer();
      renderUI();
      return;
    }
    Object.assign(results, live.data);
    if (results.discoveryError) emitServiceTrace('routing-geo-service', 'Goong', results.discoveryError);
    if (appState.explorerOpen) {
      if (!results.heroRestaurant) closeExplorer();
      else {
        if (!findRestaurantById(appState.explorerMenuId)) appState.explorerMenuId = results.heroRestaurant.id;
        loadExplorerMenu(appState.explorerMenuId);
      }
    }
    renderUI();
    enrichResultsAsync(results, origin, controller, isCurrent);
  });

  return results;
}

/**
 * Initialize Application
 */
function initApp() {
  onServiceLog(renderServiceLogs);
  syncFavoritesFromPreferences();
  refreshAreaOptions();
  renderUI();
  bindGlobalEvents();
  startPlaceholderTypewriter();
  void loadPreferenceCatalog().then((res) => {
    if (!res.ok) showNotice(res.error, 'error');
  });
  void loadSearchAreas();
  void restoreUserSession();
}

async function loadSearchAreas() {
  const res = await fetchSearchAreas();
  if (!res.ok) {
    locationStatusEl.textContent = res.error;
    return;
  }
  refreshAreaOptions(res.data);
  locationStatusEl.textContent = res.data.length ? '' : 'Chưa có khu vực tìm kiếm. Bạn có thể dùng vị trí hiện tại.';
  renderUI();
  if (!appState.deviceCoordinates) void updateWeatherAtCoordinates(getSearchOrigin(), ++locationRevision);
}

async function loadPreferenceCatalog() {
  const res = await fetchPreferenceCatalog();
  if (!res.ok) return res;
  state.setPreferenceCatalog(res.data);
  appState.preferenceCatalogReady = true;
  return res;
}

/**
 * Render main viewport & sync bottom dock chips
 */
function syncAuthHeaderButton() {
  if (!btnAuthHeaderEl || !authHeaderLabelEl) return;
  const user = state.getSession()?.currentUser;
  if (user) {
    authHeaderLabelEl.textContent = user.display_name || 'Người dùng';
    btnAuthHeaderEl.classList.add('is-signed-in');
    btnAuthHeaderEl.title = `Tài khoản: ${user.display_name}${user.email ? ` (${user.email})` : ''}`;
  } else {
    authHeaderLabelEl.textContent = 'Đăng nhập';
    btnAuthHeaderEl.classList.remove('is-signed-in');
    btnAuthHeaderEl.title = 'Đăng nhập hoặc tạo tài khoản';
  }
}

function openAuthModal() {
  modalSheetEl.classList.remove('is-personalize-sheet');
  modalSheetEl.innerHTML = renderAuthModal(state.getSession());
  modalOverlayEl.classList.add('open');
  const emailInput = modalSheetEl.querySelector('form[data-auth-action="login"] input[name="email"]');
  if (emailInput) requestAnimationFrame(() => emailInput.focus());
}

function renderUI() {
  syncFavoritesFromPreferences();
  syncAuthHeaderButton();
  const origin = getSearchOrigin();
  dockFullAddressEl.textContent = origin?.source === 'GPS'
    ? `Tìm quanh vị trí của bạn${appState.deviceAddress ? ` · ${appState.deviceAddress}` : ''}`
    : origin ? `Tìm quanh mốc ${origin.label}` : 'Chọn khu vực hoặc sử dụng vị trí hiện tại';
  budgetSelectEl.value = String(appState.budget);
  radiusSelectEl.value = String(appState.radiusKm);
  appShellEl.classList.toggle('is-home', appState.step === 'HOME');
  if (appState.explorerOpen) renderExplorer();

  if (appState.step === 'HOME') {
    btnNewSearchHeaderEl.style.display = 'none';
    btnSubmitSearchEl.classList.remove('circle-mode');
    btnSubmitSearchEl.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
        <circle cx="11" cy="11" r="8"></circle>
        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
      </svg>
      <span>Tìm quán</span>
    `;
    viewportEl.innerHTML = renderHomeHero(appState.weatherContext);
  } else {
    btnNewSearchHeaderEl.style.display = 'inline-flex';
    btnSubmitSearchEl.classList.add('circle-mode');
    btnSubmitSearchEl.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6">
        <line x1="12" y1="19" x2="12" y2="5"></line>
        <polyline points="5 12 12 5 19 12"></polyline>
      </svg>
    `;
    viewportEl.innerHTML = renderConversationStream(appState);
    syncViewportMaps(appState, {
      onSelectPlace: (targetId) => {
        if (!appState.searchResults) return;
        const all = [appState.searchResults.heroRestaurant, ...appState.searchResults.nearbyOthers];
        const chosen = all.find((r) => r.id === targetId);
        if (chosen) {
          appState.searchResults.heroRestaurant = chosen;
          appState.searchResults.nearbyOthers = all.filter((r) => r.id !== targetId);
          renderUI();
        }
      }
    });
  }
}

async function handleUserQuery(rawInput, source = 'input') {
  userQueryRequest?.abort();
  const controller = new AbortController();
  userQueryRequest = controller;
  showDishInputNotice();

  let effectiveInput = String(rawInput || '').trim();
  if (source === 'input' && normalizeDishText(effectiveInput) === 'bay gio nen an gi') {
    await replyWithWeatherSuggestions(effectiveInput, controller.signal);
    if (userQueryRequest === controller) userQueryRequest = null;
    return;
  }

  if (!effectiveInput || /^(?:(?:sáng nay|hôm nay|giờ)\s+)?(?:ăn|uống)\s+gì\??$/i.test(effectiveInput)) {
    const prefs = state.getUserPreferences();
    const favCatId = prefs.favorite_dish_category_ids?.[0];
    const favCat = favCatId && state.getDishCategoryCatalog().find((c) => c.dish_category_id === favCatId);
    if (favCat?.default_query) effectiveInput = favCat.default_query;
  }

  const result = await resolveDish(effectiveInput, source, controller.signal);
  if (controller.signal.aborted) return;
  userQueryRequest = null;
  if (!result.ok) {
    showDishInputNotice(result.error);
    return;
  }
  const dish = result.data?.dish;
  if (!dish) {
    showDishInputNotice('Chỉ nhập tên món, ví dụ “bún bò”. Chọn giá và bán kính ở các nút bên dưới.');
    return searchInputEl.focus();
  }
  if (!getSearchOrigin()) {
    locationStatusEl.textContent = 'Chọn điểm tìm kiếm trước khi tìm quán.';
    return;
  }
  searchInputEl.value = '';
  appState.dish = dish;
  appState.messages.push({ sender: 'user', text: dish });
  showSearchResults();
}

async function replyWithWeatherSuggestions(question, signal) {
  const origin = getSearchOrigin();
  let reply = 'Bạn hãy chọn khu vực hoặc dùng vị trí hiện tại để xem gợi ý món theo thời tiết.';
  if (origin) {
    const weather = await fetchWeather(origin, signal);
    if (signal.aborted) return;
    const currentOrigin = getSearchOrigin();
    if (!currentOrigin || geoPoint(currentOrigin) !== geoPoint(origin)) {
      showDishInputNotice('Vị trí đã thay đổi. Bạn hãy gửi lại câu hỏi để xem gợi ý ở vị trí mới.');
      return;
    }

    const data = weather.data;
    if (weather.ok && data?.suggestedDishes?.length === 3) {
      const dishes = new Intl.ListFormat('vi').format(data.suggestedDishes);
      reply = `Theo thời tiết hiện tại (${data.temp}°C, ${data.condition}), bạn có thể thử ${dishes}.`;
    } else {
      reply = 'Chưa lấy được gợi ý món theo thời tiết tại vị trí này. Bạn hãy thử lại sau.';
    }
  }

  searchRequest?.abort();
  closeExplorer();
  searchInputEl.value = '';
  appState.step = 'CHAT';
  appState.dish = null;
  appState.searchResults = null;
  appState.messages.push({ sender: 'user', text: question }, { sender: 'bot', text: reply });
  renderUI();
  scrollToBottom();
}

function showSearchResults() {
  closeExplorer();
  appState.step = 'RESULTS';
  appState.searchResults = runCurrentSearch();
  renderUI();
  scrollToResults();
}

function scrollToResults() {
  requestAnimationFrame(() => {
    const el = viewportEl.querySelector('.results-container');
    if (!el) return scrollToBottom();
    const offset = el.getBoundingClientRect().top - viewportEl.getBoundingClientRect().top;
    viewportEl.scrollTop += offset - 12;
  });
}

function scrollToBottom() {
  requestAnimationFrame(() => {
    viewportEl.scrollTop = viewportEl.scrollHeight;
  });
}

function startPlaceholderTypewriter() {
  const examples = ['VD: cà phê sữa', 'VD: bánh mì pate', 'VD: bún riêu cua', 'VD: phở bò'];

  let exIndex = 0;
  let charIndex = 0;
  let deleting = false;

  setInterval(() => {
    if (document.activeElement === searchInputEl && searchInputEl.value.length > 0) {
      return;
    }
    const currentFull = examples[exIndex % examples.length];

    if (!deleting) {
      charIndex++;
      searchInputEl.setAttribute('placeholder', currentFull.slice(0, charIndex));
      if (charIndex >= currentFull.length) {
        deleting = true;
      }
    } else {
      charIndex--;
      searchInputEl.setAttribute('placeholder', currentFull.slice(0, Math.max(4, charIndex)));
      if (charIndex <= 4) {
        deleting = false;
        exIndex++;
      }
    }
  }, 130);
}

async function updateWeatherAtCoordinates(coordinates, revision) {
  weatherRequest?.abort();
  appState.weatherContext = coordinates ? { loading: true } : null;
  renderUI();
  if (!coordinates) return;
  const controller = new AbortController();
  weatherRequest = controller;
  const weather = await fetchWeather(coordinates, controller.signal);
  if (revision !== locationRevision || controller.signal.aborted) return;
  appState.weatherContext = weather.ok ? { ...weather.data, weatherSource: weather.source } : { error: weather.error };
  renderUI();
}

function setDeviceLocationBusy(busy) {
  btnCurrentLocationEl.disabled = busy;
  currentLocationButtonLabelEl.textContent = busy ? 'Đang định vị…' : 'Vị trí hiện tại';
}

function useArea(areaId, notice = '') {
  const revision = ++locationRevision;
  appState.areaId = areaId;
  appState.deviceCoordinates = null;
  appState.deviceAddress = null;
  setDeviceLocationBusy(false);
  refreshAreaOptions();
  locationStatusEl.textContent = notice;
  refreshSearch();
  void updateWeatherAtCoordinates(getSearchOrigin(), revision);
}

function describeGeolocationError(error) {
  if (!error) return 'Không lấy được vị trí thiết bị. Đang dùng khu vực mặc định.';
  if (error.code === 1) {
    return 'Trình duyệt đang chặn quyền vị trí. Hãy bấm biểu tượng ghim vị trí (📍) trên thanh địa chỉ để cho phép rồi thử lại.';
  }
  if (error.code === 2) {
    return 'Không xác định được vị trí thiết bị. Hãy kiểm tra Windows Settings → Privacy & security → Location (đang bật) hoặc kết nối Wi-Fi.';
  }
  if (error.code === 3) {
    return 'Hết thời gian chờ lấy vị trí thiết bị. Vui lòng thử lại hoặc chọn khu vực có sẵn.';
  }
  return 'Không lấy được vị trí thiết bị. Bạn vẫn có thể tìm theo khu vực.';
}

function requestDeviceLocation() {
  const revision = ++locationRevision;
  const fallback = (error) => {
    if (revision !== locationRevision) return;
    const message = describeGeolocationError(error);
    useArea(appState.areaId, message);
    showNotice(message, 'error');
  };
  if (!navigator.geolocation) {
    return fallback({ code: 0 });
  }

  setDeviceLocationBusy(true);
  locationStatusEl.textContent = 'Đang yêu cầu quyền vị trí từ trình duyệt.';

  const onSuccess = ({ coords }) => {
    if (revision !== locationRevision) return;
    appState.deviceCoordinates = { latitude: coords.latitude, longitude: coords.longitude };
    appState.deviceAddress = null;
    setDeviceLocationBusy(false);
    locationStatusEl.textContent = '';
    refreshAreaOptions();
    refreshSearch();
    const point = getSearchOrigin();
    void updateWeatherAtCoordinates(point, revision);
    requestGeo('reverse', { latlng: geoPoint(point) }).then((result) => {
      if (revision === locationRevision && result?.address) {
        appState.deviceAddress = result.address;
        renderUI();
      }
    }).catch((error) => {
      if (revision === locationRevision) {
        locationStatusEl.textContent = error.message;
        showNotice(`Đã lấy tọa độ GPS nhưng chưa đọc được tên địa chỉ: ${error.message}`, 'error');
      }
    });
  };

  const onHighAccuracyError = (error) => {
    if (revision !== locationRevision) return;
    // Laptop Windows không có chip GPS thường báo POSITION_UNAVAILABLE/TIMEOUT với enableHighAccuracy: true -> tự thử lại bằng định vị Wi-Fi/mạng
    if (error && (error.code === 2 || error.code === 3)) {
      navigator.geolocation.getCurrentPosition(onSuccess, fallback, {
        enableHighAccuracy: false,
        timeout: 15000,
        maximumAge: 600000
      });
      return;
    }
    fallback(error);
  };

  navigator.geolocation.getCurrentPosition(onSuccess, onHighAccuracyError, {
    enableHighAccuracy: true,
    timeout: 8000,
    maximumAge: 300000
  });
}

/**
 * Shared handler for clicks inside Modal or Explorer Detail Pane
 */
function handleErdActionClick(e) {
  // A. Personalization Panel Chip Toggles (restriction, diet, dish-cat, transport)
  const toggleChip = e.target.closest('[data-p-toggle]');
  if (toggleChip) {
    const type = toggleChip.getAttribute('data-p-toggle');
    if (type === 'restriction') {
      toggleChip.classList.toggle('selected');
    } else if (type === 'diet') {
      const wasSelected = toggleChip.classList.contains('selected');
      modalSheetEl
        .querySelectorAll('[data-p-toggle="diet"]')
        .forEach((btn) => btn.classList.remove('selected'));
      if (!wasSelected) {
        toggleChip.classList.add('selected');
      }
    } else if (type === 'dish-cat') {
      if (toggleChip.classList.contains('selected')) {
        toggleChip.classList.remove('selected');
      } else {
        const currentSelected = modalSheetEl.querySelectorAll('[data-p-toggle="dish-cat"].selected');
        if (currentSelected.length < 3) {
          toggleChip.classList.add('selected');
        }
      }
    } else if (type === 'transport') {
      modalSheetEl
        .querySelectorAll('[data-p-toggle="transport"]')
        .forEach((btn) => btn.classList.remove('selected'));
      toggleChip.classList.add('selected');
    }
    return true;
  }

  // B. Unsave a favorite restaurant inside "Quán bạn lưu, quán đã ẩn"
  const unsaveFavBtn = e.target.closest('[data-action="unsave-fav-in-modal"]');
  if (unsaveFavBtn) {
    const restId = unsaveFavBtn.getAttribute('data-id');
    toggleFavorite(restId);
    renderUI();
    openPersonalizationModal('prefs');
    return true;
  }

  // C. Reset personalization ("Xoá thông tin")
  const resetPersonalizeBtn = e.target.closest('[data-action="reset-personalization"]');
  if (resetPersonalizeBtn) {
    void changePreferences(null, resetPersonalizeBtn);
    return true;
  }

  // E. Save personalization ("Lưu")
  const savePersonalizeBtn = e.target.closest('[data-action="save-personalization"]');
  if (savePersonalizeBtn) {
    const restrictionIds = Array.from(
      modalSheetEl.querySelectorAll('[data-p-toggle="restriction"].selected')
    ).map((el) => el.getAttribute('data-id'));

    const selectedDietEl = modalSheetEl.querySelector('[data-p-toggle="diet"].selected');
    const rawDiet = selectedDietEl ? selectedDietEl.getAttribute('data-value') : null;
    const dietMode = rawDiet === 'VEGETARIAN' ? 'VEGETARIAN' : null;

    const dishCatIds = Array.from(
      modalSheetEl.querySelectorAll('[data-p-toggle="dish-cat"].selected')
    ).map((el) => el.getAttribute('data-id'));

    const selectedTransportEl = modalSheetEl.querySelector('[data-p-toggle="transport"].selected');
    const transportMode = selectedTransportEl
      ? selectedTransportEl.getAttribute('data-value')
      : 'FLEXIBLE';

    const payload = {
      diet_mode: dietMode,
      transport_mode: transportMode,
      restriction_ids: restrictionIds,
      favorite_dish_category_ids: dishCatIds
    };

    void changePreferences(payload, savePersonalizeBtn);
    return true;
  }

  // 0A. Open Dark Popover Menu ("Giá không đúng" & "Báo cáo hoặc đóng góp") on "⋯" click
  const openMoreMenuBtn = e.target.closest('[data-action="open-more-menu"]');
  if (openMoreMenuBtn) {
    e.stopPropagation();
    const restId = openMoreMenuBtn.getAttribute('data-id');
    toggleMoreMenuPopover(openMoreMenuBtn, restId);
    return true;
  }

  // 0. Open Detailed ERD Feedback & Price Report Modal
  const openErdFeedbackBtn = e.target.closest('[data-action="open-erd-feedback-modal"]');
  if (openErdFeedbackBtn) {
    const restId = openErdFeedbackBtn.getAttribute('data-id');
    openRestaurantFeedbackModal(restId);
    return true;
  }

  // 0B. "Sai giá" link inside Menu detail pane -> opens Wrong Price Report Modal
  const openWrongPriceBtn = e.target.closest('[data-action="open-wrong-price-modal"]');
  if (openWrongPriceBtn) {
    const restId = openWrongPriceBtn.getAttribute('data-id');
    openWrongPriceReportModal(restId);
    return true;
  }

  // 0C. "Thêm quán" button at end of restaurant list -> opens Add Restaurant Modal
  const openAddRestBtn = e.target.closest('[data-action="open-add-restaurant-modal"]');
  if (openAddRestBtn) {
    openAddRestaurantModal();
    return true;
  }

  // 1. Open Contribution modal for a specific restaurant
  const openContribBtn = e.target.closest('[data-action="open-contrib-for-restaurant"]');
  if (openContribBtn) {
    const restId = openContribBtn.getAttribute('data-id');
    openPersonalizationModal('contrib', restId, 'RESTAURANT_CORRECTION');
    return true;
  }

  return false;
}

async function changePreferences(payload, button) {
  if (preferenceWritePending) return;
  if (payload && !appState.preferenceCatalogReady) {
    showNotice('Danh mục cá nhân hóa chưa tải được. Mở lại bảng cá nhân hóa để thử lại.', 'error');
    return;
  }
  const userId = state.getSession().currentUser?.user_id;
  if (payload && userId && !state.hasUserPreferences()) {
    showNotice('Chưa tải được tùy chọn tài khoản. Mở lại bảng cá nhân hóa để thử lại.', 'error');
    return;
  }
  preferenceWritePending = true;
  button.disabled = true;
  try {
    if (userId) {
      const res = await (payload ? saveUserPreferencesApi(payload) : resetUserPreferencesApi());
      if (state.getSession().currentUser?.user_id !== userId) return;
      if (!res.ok) return showNotice(res.error, 'error');
      state.applyServerUserPreferences(res.data);
    } else if (payload) {
      state.saveGuestPreferences(payload);
    } else {
      state.clearGuestPreferences();
    }
    refreshSearch();
    if (button.isConnected && modalOverlayEl.classList.contains('open')) {
      if (payload) closeModal();
      else openPersonalizationModal('prefs');
    }
    showNotice(payload ? 'Đã lưu tùy chọn cá nhân hóa.' : 'Đã xóa tùy chọn cá nhân hóa.', 'success');
  } catch {
    showNotice('Không lưu được tùy chọn vào bộ nhớ trình duyệt.', 'error');
  } finally {
    preferenceWritePending = false;
    button.disabled = false;
  }
}

async function handleErdFormSubmit(e) {
  const priceReportForm = e.target.closest('#formAddPriceReport');
  if (priceReportForm) {
    e.preventDefault();
    const restId = priceReportForm.getAttribute('data-restaurant-id');
    const fd = new FormData(priceReportForm);
    const payload = {
      menuItemId: fd.get('menuItemId'),
      observedPrice: fd.get('observedPrice'),
      evidenceUri: fd.get('evidenceUri'),
      comment: fd.get('comment')
    };

    const result = await submitPriceReportApi(restId, payload);
    if (!result.ok) {
      showNotice(result.error, 'error');
      return true;
    }
    const label = result.data.report_type === 'MISSING_PRICE' ? 'bổ sung giá' : 'báo cáo sai giá';
    showNotice(`Đã gửi ${label} để xem xét.`, 'success');
    refreshSearch();
    closeModal();
    return true;
  }

  const reviewForm = e.target.closest('#formAddReview');
  if (reviewForm) {
    e.preventDefault();
    const restId = reviewForm.getAttribute('data-restaurant-id');
    const fd = new FormData(reviewForm);
    const payload = { rating: fd.get('rating'), body: fd.get('comment') };

    const result = await submitReviewApi(restId, payload);
    if (!result.ok) {
      showNotice(result.error, 'error');
      return true;
    }
    showNotice('Đã gửi đánh giá.', 'success');
    if (modalOverlayEl.classList.contains('open')) openRestaurantFeedbackModal(restId);
    refreshSearch();
    return true;
  }

  const addNewRestForm = e.target.closest('#formAddNewRestaurant');
  if (addNewRestForm) {
    e.preventDefault();
    const fd = new FormData(addNewRestForm);
    const reqPayload = {
      contributionType: 'NEW_RESTAURANT',
      restaurantId: null,
      evidenceUri: fd.get('evidenceUri') || null,
      payloadObj: {
        name: fd.get('proposedName') || '',
        address: fd.get('proposedAddress') || '',
        location: getSelectedLocation(addNewRestForm),
        dishName: fd.get('dishName') || undefined,
        dishPrice: fd.get('dishPrice') !== '' && fd.get('dishPrice') !== null ? Number(fd.get('dishPrice')) : undefined,
        note: fd.get('note') || ''
      }
    };
    const result = await submitContributionApi(reqPayload);
    if (!result.ok) {
      showNotice(result.error, 'error');
      return true;
    }
    showNotice('Đã gửi thông tin quán mới cho Admin xác minh và hiển thị.', 'success');
    closeModal();
    return true;
  }

  const contribForm = e.target.closest('#formSubmitContribution');
  if (contribForm) {
    e.preventDefault();
    const fd = new FormData(contribForm);
    const type = fd.get('contributionType');
    const payload = { note: fd.get('note') || '' };
    if (type === 'OPERATIONAL_INFO_REPORT') {
      const parking = fd.get('proposedParking');
      if (parking) payload.parking = parking === 'true';
      if (fd.has('proposeHours')) {
        try { payload.hours = readHoursInputs(fd); }
        catch (error) { showNotice(error.message, 'error'); return true; }
      }
      if (!parking && !fd.has('proposeHours')) {
        showNotice('Chọn giờ mở cửa hoặc chỗ đỗ xe để báo cáo.', 'error');
        return true;
      }
    } else if (type === 'RESTAURANT_CORRECTION') {
      payload.name = fd.get('proposedName') || undefined;
      payload.address = fd.get('proposedAddress') || undefined;
      payload.phone = fd.get('proposedPhone') || undefined;
      payload.location = getSelectedLocation(contribForm);
    } else if (type === 'MENU_CORRECTION') {
      payload.dishName = fd.get('dishName') || undefined;
      if (fd.get('dishPrice') !== '') payload.dishPrice = Number(fd.get('dishPrice'));
    }
    const reqPayload = {
      contributionType: type,
      restaurantId: fd.get('restaurantId') || null,
      evidenceUri: fd.get('evidenceUri') || null,
      payloadObj: payload
    };
    const result = await submitContributionApi(reqPayload);
    if (!result.ok) {
      showNotice(result.error, 'error');
      return true;
    }
    showNotice('Đã gửi phản hồi để xem xét.', 'success');
    closeModal();
    return true;
  }

  return false;
}

/**
 * Lightweight toast notice for API results (errors from auth guard / validation)
 */
let noticeTimer = null;
function showNotice(message, type = 'info') {
  let el = document.getElementById('appNoticeToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'appNoticeToast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.className = `app-notice-toast ${type} show`;
  el.textContent = message;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => el.classList.remove('show'), 3800);
}

function renderSessionContext(bar) {
  if (!bar?.isConnected || !modalOverlayEl.classList.contains('open')) return;
  const { rerender, restaurantId } = bar.dataset;
  if (rerender === 'auth-modal') {
    const user = state.getSession()?.currentUser;
    if (user) {
      closeModal();
      showNotice(`Xin chào, ${user.display_name}!`);
    } else {
      openAuthModal();
    }
  } else if (rerender === 'feedback') openRestaurantFeedbackModal(restaurantId);
  else if (rerender === 'price-report') openWrongPriceReportModal(restaurantId);
  else if (rerender === 'add-restaurant') openAddRestaurantModal();
  else if (rerender === 'prefs') openPersonalizationModal('prefs');
  else openPersonalizationModal('contrib', appState.erdPreselectedRestaurantId, appState.erdPreselectedContribType);
}

async function syncAuthenticatedPreferences(importGuest = false) {
  const userId = state.getSession().currentUser?.user_id;
  if (!userId) return;
  const res = await (importGuest
    ? syncGuestPreferencesApi(state.getGuestRawPreferences())
    : fetchUserPreferencesApi());
  if (state.getSession().currentUser?.user_id !== userId) return;
  if (!res.ok) return showNotice(res.error, 'error');
  state.applyServerUserPreferences(res.data);
  renderUI();
}

async function restoreUserSession() {
  const version = authVersion;
  const result = await requestAuth('current');
  if (version !== authVersion) return;
  if (!result.ok) return showNotice(result.error, 'error');
  const previousUser = state.getSession().currentUser?.user_id;
  state.setAuthSession('user', result.data);
  syncAuthHeaderButton();
  if (result.data?.user) {
    await syncAuthenticatedPreferences();
  }
  if (previousUser !== state.getSession().currentUser?.user_id) {
    if (modalSheetEl.querySelector('.owner-panel')) closeModal();
    refreshSearch();
    renderSessionContext(modalSheetEl.querySelector('.session-bar'));
  }
}

async function handleAuthSubmit(form) {
  if (authPending) return;
  authPending = true;
  authVersion++;
  const action = form.dataset.authAction;
  const bar = form.closest('.session-bar');
  const button = form.querySelector('button[type="submit"]');
  const error = bar.querySelector('[data-auth-error]');
  error.hidden = true;
  button.disabled = true;
  const body = action === 'logout' ? undefined : Object.fromEntries(new FormData(form));
  const result = await requestAuth(action, { body });
  authPending = false;
  button.disabled = false;
  if (!result.ok) {
    error.textContent = result.error;
    error.hidden = false;
    if (!bar.isConnected) showNotice(result.error, 'error');
    return;
  }
  state.setAuthSession('user', result.data);
  syncAuthHeaderButton();
  if (result.data?.user) {
    await syncAuthenticatedPreferences(true);
  } else {
    syncFavoritesFromPreferences();
  }
  refreshSearch();
  renderSessionContext(bar);
}

/**
 * Event Delegation & Handlers
 */
function handleSearchControls(event) {
  const sortChip = event.target.closest('[data-sort]');
  const page = event.target.closest('[data-search-offset]');
  if (!sortChip && !page) return false;
  if (sortChip) appState.sortBy = sortChip.dataset.sort;
  appState.searchResults = runCurrentSearch(page ? Number(page.dataset.searchOffset) : 0);
  renderUI();
  return true;
}

function bindGlobalEvents() {
  bindAddressLookup(modalSheetEl, getSearchOrigin);
  btnCurrentLocationEl.addEventListener('click', requestDeviceLocation);

  btnSubmitSearchEl.addEventListener('click', () => void handleUserQuery(searchInputEl.value));
  searchInputEl.addEventListener('input', () => {
    userQueryRequest?.abort();
    showDishInputNotice();
  });

  searchInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      void handleUserQuery(searchInputEl.value);
    }
  });

  const resetToHome = () => {
    searchRequest?.abort();
    userQueryRequest?.abort();
    closeExplorer();
    appState.step = 'HOME';
    appState.dish = null;
    appState.budget = DEFAULT_BUDGET;
    appState.radiusKm = DEFAULT_RADIUS_KM;
    appState.partySize = 1;
    appState.messages = [];
    appState.searchResults = null;
    searchInputEl.value = '';
    showDishInputNotice();
    renderUI();
  };

  btnNewSearchHeaderEl.addEventListener('click', resetToHome);
  document.getElementById('brandHomeBtn').addEventListener('click', resetToHome);

  document.getElementById('btnPersonalizeHeader').addEventListener('click', () => {
    openPersonalizationModal('prefs');
  });

  btnAuthHeaderEl?.addEventListener('click', () => {
    openAuthModal();
  });

  areaSelectEl.addEventListener('change', () => {
    if (areaSelectEl.value !== 'gps') useArea(areaSelectEl.value);
  });

  budgetSelectEl.addEventListener('change', () => {
    appState.budget = Number(budgetSelectEl.value);
    refreshSearch();
  });

  radiusSelectEl.addEventListener('change', () => {
    appState.radiusKm = Number(radiusSelectEl.value);
    refreshSearch();
  });

  // Delegated clicks inside Main Viewport
  viewportEl.addEventListener('click', (e) => {
    if (handleErdActionClick(e)) return;
    if (handleSearchControls(e)) return;
    if (e.target.closest('[data-action="retry-search"]')) {
      refreshSearch({ keepPage: true });
      return;
    }

    const foodArt = e.target.closest('[data-quick-dish]');
    if (foodArt) {
      void handleUserQuery(foodArt.getAttribute('data-quick-dish'));
      return;
    }

    if (e.target.closest('#btnWeatherSuggestion')) {
      void handleUserQuery(appState.weatherContext.suggestedQuery, 'suggestion');
      return;
    }

    const viewTab = e.target.closest('[data-view-mode]');
    if (viewTab) {
      appState.viewMode = viewTab.getAttribute('data-view-mode');
      renderUI();
      return;
    }

    const favBtn = e.target.closest('[data-action="toggle-fav"]');
    if (favBtn) {
      toggleFavorite(favBtn.getAttribute('data-id'));
      renderUI();
      return;
    }

    // 7. Click "🍴 Menu" button -> Opens the 2-column "Quán quanh bạn" Menu Detail view on Desktop, or Clean Menu Sheet on Mobile
    const menuBtn = e.target.closest('[data-action="open-menu"]');
    if (menuBtn) {
      const id = menuBtn.getAttribute('data-id');
      if (desktopQuery.matches) {
        openExplorer(id);
      } else {
        openCleanMenuModal(id);
      }
      return;
    }

    const dirBtn = e.target.closest('[data-action="open-directions"]');
    if (dirBtn) {
      openDirections(dirBtn.getAttribute('data-id'));
      return;
    }

    const promoteCard = e.target.closest('[data-action="promote-hero"]');
    if (promoteCard && appState.searchResults) {
      const targetId = promoteCard.getAttribute('data-id');
      const all = [appState.searchResults.heroRestaurant, ...appState.searchResults.nearbyOthers];
      const chosen = all.find((r) => r.id === targetId);
      if (chosen) {
        appState.searchResults.heroRestaurant = chosen;
        appState.searchResults.nearbyOthers = all.filter((r) => r.id !== targetId);
        appState.viewMode = 'list';
        renderUI();
      }
      return;
    }

    if (e.target.closest('#btnOpenExplorer') || e.target.closest('#btnOpenExplorerMore')) {
      openExplorer(appState.searchResults?.heroRestaurant?.id || null);
    }
  });

  // Places Explorer interactions
  placesExplorerEl.addEventListener('click', (e) => {
    if (handleErdActionClick(e)) return;
    if (handleSearchControls(e)) return;

    if (e.target.closest('[data-action="close-explorer"]')) {
      closeExplorer();
      return;
    }

    const favBtn = e.target.closest('[data-action="toggle-fav"]');
    if (favBtn) {
      toggleFavorite(favBtn.getAttribute('data-id'));
      renderUI();
      return;
    }

    const menuBtn = e.target.closest('[data-action="explorer-menu"]');
    if (menuBtn) {
      const id = menuBtn.getAttribute('data-id');
      if (desktopQuery.matches) {
        appState.explorerMenuId = id;
        loadExplorerMenu(id);
      } else {
        openCleanMenuModal(id);
      }
      return;
    }

    const dirBtn = e.target.closest('[data-action="open-directions"]');
    if (dirBtn) {
      openDirections(dirBtn.getAttribute('data-id'));
    }
  });

  // SOA Trace drawer (desktop)
  document.getElementById('btnToggleSoaPanel').addEventListener('click', () => {
    document.body.classList.toggle('soa-panel-open');
  });
  document.getElementById('btnCloseSoaPanel').addEventListener('click', () => {
    document.body.classList.remove('soa-panel-open');
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.more-menu-popover') && !e.target.closest('[data-action="open-more-menu"]')) {
      closeMoreMenuPopover();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (document.getElementById('moreActionsPopover')) {
      closeMoreMenuPopover();
      return;
    }
    if (modalOverlayEl.classList.contains('open')) closeModal();
    else if (appState.explorerOpen) closeExplorer();
    else document.body.classList.remove('soa-panel-open');
  });

  // Modal Close, ERD Action Clicks & Form Submits
  modalOverlayEl.addEventListener('click', (e) => {
    if (e.target === modalOverlayEl || e.target.closest('#btnCloseModal')) {
      closeModal();
      return;
    }
    if (e.target.closest('[data-action="open-owner-panel"]')) {
      const actorId = state.getSession().currentUser?.user_id;
      if (!actorId) return;
      mountOwnerPanel(modalSheetEl, {
        isCurrent: () => modalOverlayEl.classList.contains('open') && state.getSession().currentUser?.user_id === actorId,
        onChange: refreshSearch
      });
      return;
    }
    if (e.target.closest('[data-action="open-directions"]')) {
      const id = e.target.closest('[data-action="open-directions"]').getAttribute('data-id');
      openDirections(id);
      return;
    }
    handleErdActionClick(e);
  });

  modalSheetEl.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-auth-action]');
    if (form) {
      e.preventDefault();
      void handleAuthSubmit(form);
    } else {
      void handleErdFormSubmit(e);
    }
  });

  window.addEventListener('focus', () => {
    if (!authPending) void restoreUserSession();
    if (!appState.areas.length) void loadSearchAreas();
    else if (appState.step === 'RESULTS') refreshSearch({ keepPage: true });
  });

}

function findRestaurantById(restaurantId) {
  const all = appState.searchResults
    ? [appState.searchResults.heroRestaurant, ...appState.searchResults.nearbyOthers]
    : [];
  return all.find((r) => r?.id === restaurantId);
}

/**
 * Open Clean Menu Modal (Matches the right-hand menu pane in the user's screenshot)
 */
function loadMenu(place) {
  if (place.isDiscoverySuggestion || place.menuLoaded) return Promise.resolve();
  if (!menuRequests.has(place)) {
    place.menuError = '';
    menuRequests.set(place, fetchRestaurantMenu(place.restaurant_id).then((res) => {
      if (res.ok) {
        place.menu = res.data;
        place.menuLoaded = true;
      } else {
        place.menuError = res.error;
      }
    }).finally(() => menuRequests.delete(place)));
  }
  return menuRequests.get(place);
}

function openCleanMenuModal(restaurantId) {
  const target = findRestaurantById(restaurantId);
  if (!target) return;
  const paint = () => { modalSheetEl.innerHTML = renderCleanMenuModal(target); };
  modalSheetEl.classList.remove('is-personalize-sheet');
  const loading = loadMenu(target);
  paint();
  modalOverlayEl.classList.add('open');
  const content = modalSheetEl.firstElementChild;
  void loading.then(() => {
    if (content.isConnected && modalOverlayEl.classList.contains('open')) paint();
  });
}

let moreMenuAnchorEl = null;

function closeMoreMenuPopover() {
  const existing = document.getElementById('moreActionsPopover');
  if (existing) existing.remove();
  moreMenuAnchorEl = null;
}

function toggleMoreMenuPopover(anchorBtn, restaurantId) {
  const existing = document.getElementById('moreActionsPopover');
  if (existing && moreMenuAnchorEl === anchorBtn) {
    closeMoreMenuPopover();
    return;
  }
  closeMoreMenuPopover();

  const popover = document.createElement('div');
  popover.id = 'moreActionsPopover';
  popover.className = 'more-menu-popover';
  popover.setAttribute('role', 'menu');
  popover.innerHTML = renderMoreActionsPopover(restaurantId);
  document.body.appendChild(popover);
  moreMenuAnchorEl = anchorBtn;

  // Position anchored to the "⋯" button, keeping inside viewport bounds
  const rect = anchorBtn.getBoundingClientRect();
  const popRect = popover.getBoundingClientRect();
  const margin = 12;
  let left = rect.right - popRect.width;
  if (left < margin) left = margin;
  if (left + popRect.width > window.innerWidth - margin) {
    left = Math.max(margin, window.innerWidth - popRect.width - margin);
  }
  let top = rect.bottom + 8;
  if (top + popRect.height > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - popRect.height - 8);
  }
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;

  popover.addEventListener('click', (e) => {
    const wrongPriceBtn = e.target.closest('[data-action="more-menu-wrong-price"]');
    if (wrongPriceBtn) {
      const id = wrongPriceBtn.getAttribute('data-id');
      closeMoreMenuPopover();
      openWrongPriceReportModal(id);
      return;
    }
    const contribBtn = e.target.closest('[data-action="more-menu-contrib"]');
    if (contribBtn) {
      const id = contribBtn.getAttribute('data-id');
      closeMoreMenuPopover();
      openPersonalizationModal('contrib', id, 'RESTAURANT_CORRECTION');
    }
  });
}

/**
 * Open Reviews-Only Modal
 */
function openRestaurantFeedbackModal(restaurantId) {
  const target = findRestaurantById(restaurantId);
  if (!target) return;

  modalSheetEl.classList.remove('is-personalize-sheet');
  modalSheetEl.innerHTML = renderMenuAndFeedbackModal(target, state.getSession());
  modalOverlayEl.classList.add('open');

  const list = modalSheetEl.querySelector('.feedback-list');
  list.textContent = 'Đang tải đánh giá…';
  void fetchRestaurantReviews(target.restaurant_id).then((res) => {
    if (!list.isConnected || !modalOverlayEl.classList.contains('open')) return;
    if (!res.ok) {
      list.textContent = res.error;
      list.setAttribute('role', 'alert');
      return;
    }
    target.reviews = res.data.reviews;
    target.reviewCount = res.data.reviewCount;
    target.rating = res.data.rating;
    target.featuredReview = res.data.featuredReview;
    const updated = document.createElement('div');
    updated.innerHTML = renderMenuAndFeedbackModal(target, state.getSession());
    list.replaceWith(updated.querySelector('.feedback-list'));
  });
}

/**
 * Open Wrong Price Report Modal (opened from "Giá không đúng" in the "⋯" menu)
 */
function openWrongPriceReportModal(restaurantId) {
  const target = findRestaurantById(restaurantId);
  if (!target) return;

  modalSheetEl.classList.remove('is-personalize-sheet');
  modalSheetEl.innerHTML = '<p role="status">Đang tải thực đơn…</p><button type="button" id="btnCloseModal">Đóng</button>';
  modalOverlayEl.classList.add('open');
  const content = modalSheetEl.firstElementChild;
  void loadMenu(target).then(() => {
    if (!content.isConnected || !modalOverlayEl.classList.contains('open')) return;
    if (target.menuError) {
      content.textContent = target.menuError;
      content.setAttribute('role', 'alert');
      return;
    }
    modalSheetEl.innerHTML = renderWrongPriceReportModal(target, state.getSession());
  });
}

/**
 * Open Add New Restaurant Modal (opened from "Thêm quán" at the end of the restaurant list)
 */
function openAddRestaurantModal() {
  modalSheetEl.classList.remove('is-personalize-sheet');
  modalSheetEl.innerHTML = renderAddRestaurantModal(state.getSession());
  modalOverlayEl.classList.add('open');
}

/**
 * Open Personalization or Contribution Modal
 */
function openPersonalizationModal(activeTab = 'prefs', preselectedRestaurantId = null, preselectedContribType = null) {
  appState.erdPreselectedRestaurantId = preselectedRestaurantId;
  appState.erdPreselectedContribType = preselectedContribType;
  let modalContent;
  let restaurants = getAllResultPlaces().filter((place) => !place.isDiscoverySuggestion);
  let loadingError = '';
  const paint = () => {
    modalSheetEl.classList.toggle('is-personalize-sheet', activeTab === 'prefs');
    modalSheetEl.innerHTML = renderPersonalizationAndErdModal({
      activeTab,
      userPrefs: state.getUserPreferences(),
      dietaryCatalog: state.getDietaryCatalog(),
      dishCategoryCatalog: state.getDishCategoryCatalog(),
      allRestaurants: restaurants,
      preselectedRestaurantId,
      preselectedContribType,
      session: state.getSession()
    });
    modalContent = modalSheetEl.firstElementChild;
    if (loadingError) {
      const error = document.createElement('p');
      error.setAttribute('role', 'alert');
      error.textContent = loadingError;
      modalContent?.append(error);
    }
  };
  paint();
  modalOverlayEl.classList.add('open');
  const initialContent = modalContent;
  const isCurrent = () => initialContent.isConnected && modalOverlayEl.classList.contains('open');
  const userId = state.getSession().currentUser?.user_id;

  if (activeTab === 'prefs') {
    const prefs = userId ? fetchUserPreferencesApi() : Promise.resolve(null);
    const catalog = appState.preferenceCatalogReady ? Promise.resolve(null) : loadPreferenceCatalog();
    const favorites = !userId && state.getGuestRawPreferences().favorite_restaurant_ids.length
      ? fetchRestaurantList() : Promise.resolve(null);
    void Promise.all([prefs, catalog, favorites]).then(([profile, preferenceCatalog, list]) => {
      if (!isCurrent() || state.getSession().currentUser?.user_id !== userId) return;
      if (profile?.ok && !preferenceWritePending) state.applyServerUserPreferences(profile.data);
      if (list?.ok) state.setRestaurantNames(list.data);
      loadingError = [profile, preferenceCatalog, list].filter((res) => res && !res.ok).map((res) => res.error).join(' · ');
      paint();
    });
  } else {
    const contribution = modalSheetEl.querySelector('#formSubmitContribution');
    contribution.addEventListener('change', (event) => {
      if (event.target.name === 'contributionType') {
        for (const section of contribution.querySelectorAll('[data-contribution-fields]')) {
          section.hidden = section.dataset.contributionFields !== event.target.value;
        }
      }
      if (event.target.name === 'proposeHours') {
        contribution.querySelector('[data-proposed-hours]').hidden = !event.target.checked;
      }
    });
    const select = contribution.querySelector('select[name="restaurantId"]');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = 'Đang tải danh sách quán…';
    select.after(status);
    void fetchRestaurantList().then((list) => {
      if (!isCurrent()) return;
      if (!list.ok) {
        status.textContent = list.error;
        return;
      }
      const selected = select.value || preselectedRestaurantId;
      select.replaceChildren(...list.data.map((row) => new Option(row.name, row.restaurant_id)));
      if (list.data.some((row) => row.restaurant_id === selected)) select.value = selected;
      status.textContent = list.data.length ? '' : 'Chưa có quán công khai.';
    });
  }
}

function closeModal() {
  stopVisitPolling?.();
  stopVisitPolling = undefined;
  modalOverlayEl.classList.remove('open');
  if (modalSheetEl.querySelector('.owner-panel')) modalSheetEl.replaceChildren();
}

function getAllResultPlaces() {
  const results = appState.searchResults;
  return results ? [results.heroRestaurant, ...results.nearbyOthers].filter(Boolean) : [];
}

async function toggleFavorite(id) {
  if (preferenceWritePending) return;
  const wasFav = appState.favorites.has(id);
  const userId = state.getSession().currentUser?.user_id;
  preferenceWritePending = true;
  try {
    if (userId) {
      const res = await (wasFav ? removeFavoriteRestaurantApi(id) : addFavoriteRestaurantApi(id));
      if (state.getSession().currentUser?.user_id !== userId) return;
      if (!res.ok) return showNotice(res.error, 'error');
      state.applyServerUserPreferences({ ...state.getUserPreferences(), ...res.data, user_id: userId });
    } else {
      const ids = new Set(state.getGuestRawPreferences().favorite_restaurant_ids);
      if (wasFav) ids.delete(id);
      else ids.add(id);
      state.saveGuestPreferences({ favorite_restaurant_ids: [...ids] });
    }
    renderUI();
    if (modalOverlayEl.classList.contains('open') && modalSheetEl.classList.contains('is-personalize-sheet')) {
      openPersonalizationModal('prefs');
    }
  } catch {
    showNotice('Không lưu được quán vào bộ nhớ trình duyệt.', 'error');
  } finally {
    preferenceWritePending = false;
  }
}

async function openDirections(id) {
  const place = findRestaurantById(id);
  if (!place?.searchAnchor) return;
  stopVisitPolling?.();
  const origin = geoPoint(place.searchAnchor);
  const destination = place.nearestLocation?.location_id ? geoPoint(place) : `${place.name} ${place.address}`;
  const walking = place.transportMode === 'WALKING';
  const mapsUrl = new URL('https://www.google.com/maps/dir/');
  mapsUrl.search = new URLSearchParams({ api: '1', origin, destination, ...(walking ? { travelmode: 'walking' } : {}) });

  modalSheetEl.classList.remove('is-personalize-sheet');
  modalSheetEl.innerHTML = `
    <div class="modal-header">
      <h2>Chỉ đường đến quán</h2>
      <button class="btn-close-modal" id="btnCloseModal" aria-label="Đóng">✕</button>
    </div>
    <div class="feedback-form-box directions-route-box" data-goong-route></div>
  `;
  const routeBody = modalSheetEl.querySelector('[data-goong-route]');
  const title = document.createElement('strong');
  title.className = 'directions-place-title';
  title.textContent = place.name;
  const departure = document.createElement('p');
  departure.className = 'directions-departure';
  departure.textContent = place.searchAnchor.source === 'GPS'
    ? 'Từ vị trí của bạn'
    : `Từ mốc ${place.searchAnchor.label}`;
  const summary = document.createElement('p');
  summary.className = 'directions-summary';
  summary.textContent = walking ? 'Xem đường đi bộ trong ứng dụng bản đồ.' : 'Đang tìm tuyến đường xe máy…';
  const actions = document.createElement('div');
  actions.className = 'directions-actions';
  const fallback = document.createElement('a');
  fallback.className = 'btn-directions-gmaps';
  fallback.href = mapsUrl.toString();
  fallback.target = '_blank';
  fallback.rel = 'noopener noreferrer';
  fallback.innerHTML = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
      <circle cx="12" cy="10" r="3"></circle>
    </svg>
    <span>Mở Google Maps</span>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
      <polyline points="15 3 21 3 21 9"></polyline>
      <line x1="10" y1="14" x2="21" y2="3"></line>
    </svg>
  `;
  actions.append(fallback);
  const visitControls = document.createElement('div');
  const visitCount = document.createElement('p');
  actions.append(visitControls);
  const liveMapBox = document.createElement('div');
  liveMapBox.className = 'directions-live-map';
  routeBody.append(title, departure, liveMapBox, summary, visitCount, actions);
  modalOverlayEl.classList.add('open');
  stopVisitPolling = mountVisitControls({
    host: visitControls, badge: visitCount, place, user: state.getSession().currentUser,
    updatePlaceCount: (restaurantId, count) => {
      const target = findRestaurantById(restaurantId);
      if (target) target.visitIntentCount = count;
    },
    isCurrent: () => routeBody.isConnected && modalOverlayEl.classList.contains('open'),
    signIn: () => { stopVisitPolling?.(); openAuthModal(); }
  });
  if (place.latitude !== null && place.longitude !== null) {
    void mountDirectionsModalMap(liveMapBox, place.searchAnchor, place, null);
  } else {
    liveMapBox.remove();
  }
  if (walking) return;
  if (!place.nearestLocation?.location_id) {
    summary.textContent = 'Quán chưa có tọa độ để tính tuyến đường.';
    return;
  }

  try {
    const route = await fetchDirectionsRoute(place.searchAnchor, place);
    if (!routeBody.isConnected) return;
    if (!route) {
      summary.textContent = 'Không tìm thấy tuyến đường phù hợp.';
      return;
    }
    if (route.polyline && liveMapBox.isConnected) {
      void mountDirectionsModalMap(liveMapBox, place.searchAnchor, place, route.polyline);
    }
    const distanceText = route.distance_m < 1000
      ? `${Math.round(route.distance_m)} m`
      : `${(route.distance_m / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km`;
    const travelMin = Math.ceil(route.duration_s / 60);
    summary.textContent = `Goong · ${distanceText} · khoảng ${travelMin} phút đi xe máy`;
    place.routeDistanceKm = route.distance_m / 1000;
    place.travelMinutes = travelMin;
    place.routeSource = 'DIRECTIONS';
    if (route.steps.length) {
      const steps = document.createElement('ol');
      steps.className = 'directions-steps';
      for (const instruction of route.steps) {
        const item = document.createElement('li');
        item.textContent = instruction;
        steps.append(item);
      }
      routeBody.insertBefore(steps, actions);
    }
  } catch (error) {
    if (routeBody.isConnected) summary.textContent = error.message;
  }
}

function renderExplorer() {
  const scrollList = placesExplorerEl.querySelector('.explorer-list');
  const scrollPane = placesExplorerEl.querySelector('.explorer-detail-pane');
  const listTop = scrollList ? scrollList.scrollTop : 0;
  const paneTop = scrollPane ? scrollPane.scrollTop : 0;

  placesExplorerEl.innerHTML = renderPlacesExplorer(appState, appState.explorerMenuId);

  const newList = placesExplorerEl.querySelector('.explorer-list');
  if (newList) newList.scrollTop = listTop;
  const newPane = placesExplorerEl.querySelector('.explorer-detail-pane');
  if (newPane && paneTop) newPane.scrollTop = paneTop;
}

function openExplorer(preselectMenuId = null) {
  if (!appState.searchResults) return;
  appState.explorerOpen = true;
  appState.explorerMenuId = preselectMenuId || appState.searchResults.heroRestaurant?.id || null;
  loadExplorerMenu(appState.explorerMenuId);
  placesExplorerEl.classList.add('open');
  placesExplorerEl.setAttribute('aria-hidden', 'false');
}

function loadExplorerMenu(id) {
  const target = findRestaurantById(id);
  const loading = target && loadMenu(target);
  renderExplorer();
  if (loading) void loading.then(() => {
    if (appState.explorerOpen && appState.explorerMenuId === id) renderExplorer();
  });
}

function closeExplorer() {
  appState.explorerOpen = false;
  placesExplorerEl.classList.remove('open');
  placesExplorerEl.setAttribute('aria-hidden', 'true');
}

function renderServiceLogs(logs) {
  if (!serviceLogBoxEl) return;
  serviceLogBoxEl.innerHTML = logs
    .slice(0, 12)
    .map(
      (l) => `
      <div class="log-entry">
        <div>
          <span class="svc-name">[${escapeHtml(l.serviceName)}]</span>
          <span class="svc-time">${escapeHtml(l.timeStr)}</span>
        </div>
        <div style="color:#A7F3D0;">${escapeHtml(l.endpoint)}</div>
        <div>${escapeHtml(l.payloadSummary)}</div>
      </div>
    `
    )
    .join('');
}

window.addEventListener('storage', (event) => {
  if (event.key === GUEST_STORAGE_KEY && !state.getSession().currentUser) refreshSearch();
});

initApp();
