import { requestGeo, geoPoint } from '../api/geo.js';
import { formatK } from './format.js';

const OSM_FALLBACK_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap'
    }
  },
  layers: [{ id: 'osm-tiles', type: 'raster', source: 'osm' }]
};

let stylePromise = null;
const routeGeometryCache = new Map();

let heroStageEl = null;
let heroMap = null;
let heroReady = false;
let heroMarkers = [];
let currentHeroKey = '';

let fullStageEl = null;
let fullMap = null;
let fullReady = false;
let fullMarkers = [];
let currentFullKey = '';

let modalMap = null;

function validCoord(lat, lng) {
  return Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) &&
    Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180;
}

export function decodePolyline(encoded) {
  if (typeof encoded !== 'string' || !encoded) return [];
  const coords = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index <= encoded.length);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index <= encoded.length);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);

    coords.push([lng * 1e-5, lat * 1e-5]);
  }
  return coords;
}

async function resolveMapStyle() {
  if (!stylePromise) {
    stylePromise = requestGeo('map-config', {})
      .then((config) => config.style_url || OSM_FALLBACK_STYLE)
      .catch((error) => {
        stylePromise = null;
        throw error;
      });
  }
  return stylePromise;
}

async function waitForMapLibre(maxWaitMs = 4000) {
  if (globalThis.maplibregl) return globalThis.maplibregl;
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 80));
    if (globalThis.maplibregl) return globalThis.maplibregl;
  }
  return null;
}

export async function fetchDirectionsRoute(origin, dest) {
  if (!validCoord(origin?.latitude, origin?.longitude) || !validCoord(dest?.latitude, dest?.longitude)) {
    return null;
  }
  const key = `${Number(origin.latitude).toFixed(5)},${Number(origin.longitude).toFixed(5)}->${Number(dest.latitude).toFixed(5)},${Number(dest.longitude).toFixed(5)}`;
  if (routeGeometryCache.has(key)) return routeGeometryCache.get(key);

  const pending = requestGeo('directions', {
    origin: geoPoint(origin),
    destination: geoPoint(dest)
  })
    .then((route) => {
      if (!route) return null;
      const decoded = decodePolyline(route.polyline);
      return {
        ...route,
        coordinates: decoded.length >= 2 ? decoded : null
      };
    })
    .catch((err) => {
      routeGeometryCache.delete(key);
      throw err;
    });

  routeGeometryCache.set(key, pending);
  return pending;
}

async function fetchRouteCoordinates(origin, dest) {
  try {
    const route = await fetchDirectionsRoute(origin, dest);
    return route?.coordinates || null;
  } catch {
    return null;
  }
}

function ensureRouteLayers(map) {
  if (map.getSource('mgd-route')) return;
  map.addSource('mgd-route', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] }
  });
  map.addLayer({
    id: 'mgd-route-casing',
    type: 'line',
    source: 'mgd-route',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#FFFFFF', 'line-width': 6, 'line-opacity': 0.85 }
  });
  map.addLayer({
    id: 'mgd-route-line',
    type: 'line',
    source: 'mgd-route',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#D95D24', 'line-width': 3.8, 'line-opacity': 0.95 }
  });
}

function setRouteLine(map, coordinates) {
  ensureRouteLayers(map);
  const src = map.getSource('mgd-route');
  if (!src) return;
  src.setData(
    coordinates && coordinates.length >= 2
      ? {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates }
        }
      : { type: 'FeatureCollection', features: [] }
  );
}

function createOriginDotElement() {
  const el = document.createElement('div');
  el.className = 'mgd-origin-dot';
  el.title = 'Điểm xuất phát của bạn';
  return el;
}

function createDestPinElement(label) {
  const el = document.createElement('div');
  el.className = 'mgd-dest-pin';
  el.innerHTML = `<span class="mgd-dest-pin-head">🍴</span>${label ? `<span class="mgd-dest-pin-label">${label}</span>` : ''}`;
  return el;
}

function fitPoints(map, ml, coords, padding) {
  if (!coords.length) return;
  if (coords.length === 1) {
    map.jumpTo({ center: coords[0], zoom: 15.6 });
    return;
  }
  const bounds = new ml.LngLatBounds(coords[0], coords[0]);
  for (const c of coords) bounds.extend(c);
  map.fitBounds(bounds, { padding, maxZoom: 16, duration: 0 });
}

async function syncHeroMinimap(hero) {
  const slot = document.getElementById('heroLiveMinimap');
  if (!slot || !hero || !validCoord(hero.latitude, hero.longitude)) return;

  const ml = await waitForMapLibre();
  if (!ml) return showMapError(slot, 'Không tải được thư viện bản đồ.');
  if (!slot.isConnected) return;

  if (!heroStageEl) {
    heroStageEl = document.createElement('div');
    heroStageEl.className = 'live-map-stage';
  }
  if (slot.firstElementChild !== heroStageEl) {
    slot.replaceChildren(heroStageEl);
  }
  slot.closest('.card-minimap-header')?.classList.add('has-live-map');

  if (!heroMap) {
    const style = await resolveMapStyle();
    if (!slot.isConnected) return;
    heroMap = new ml.Map({
      container: heroStageEl,
      style,
      center: [Number(hero.longitude), Number(hero.latitude)],
      zoom: 15.2,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false
    });

    await new Promise((resolve) => {
      if (heroMap.loaded()) return resolve();
      heroMap.once('load', resolve);
      setTimeout(resolve, 1800);
    });
    heroReady = true;
  } else {
    heroMap.resize();
  }

  if (!heroReady || !slot.isConnected) return;

  const anchor = hero.searchAnchor;
  const hasOrigin = validCoord(anchor?.latitude, anchor?.longitude);
  const nextKey = `${hero.id}|${hero.latitude},${hero.longitude}|${hasOrigin ? `${anchor.latitude},${anchor.longitude}` : 'no-origin'}`;
  if (nextKey === currentHeroKey) {
    heroMap.resize();
    return;
  }
  currentHeroKey = nextKey;

  for (const m of heroMarkers) m.remove();
  heroMarkers = [];

  const destLngLat = [Number(hero.longitude), Number(hero.latitude)];
  const shortName = String(hero.name || '').split('-')[0].trim().slice(0, 26);
  const destMarker = new ml.Marker({ element: createDestPinElement(shortName), anchor: 'bottom' })
    .setLngLat(destLngLat)
    .addTo(heroMap);
  heroMarkers.push(destMarker);

  const points = [destLngLat];
  if (hasOrigin) {
    const originLngLat = [Number(anchor.longitude), Number(anchor.latitude)];
    const originMarker = new ml.Marker({ element: createOriginDotElement(), anchor: 'center' })
      .setLngLat(originLngLat)
      .addTo(heroMap);
    heroMarkers.push(originMarker);
    points.unshift(originLngLat);
  }
  setRouteLine(heroMap, []);

  fitPoints(heroMap, ml, points, { top: 44, bottom: 26, left: 48, right: 92 });

  if (hasOrigin) {
    let route = null;
    try {
      route = await fetchDirectionsRoute(anchor, hero);
    } catch {
      route = null;
    }
    if (route && currentHeroKey === nextKey && heroMap) {
      if (route.coordinates) {
        setRouteLine(heroMap, route.coordinates);
        fitPoints(heroMap, ml, route.coordinates, { top: 42, bottom: 24, left: 44, right: 88 });
      }
      if (hero.transportMode !== 'WALKING' && Number.isFinite(route.distance_m) && Number.isFinite(route.duration_s)) {
        const distKm = route.distance_m / 1000;
        const travelMin = Math.ceil(route.duration_s / 60);
        hero.routeDistanceKm = distKm;
        hero.travelMinutes = travelMin;
        hero.routeSource = 'DIRECTIONS';
        const card = slot.closest('.hero-restaurant-card');
        if (card) {
          const pillEl = card.querySelector('[data-hero-travel-pill]');
          if (pillEl) pillEl.textContent = `${travelMin} phút đi xe`;
          const minEl = card.querySelector('[data-hero-travel-minutes]');
          if (minEl) minEl.textContent = `🛵 ${travelMin} phút`;
          const distEl = card.querySelector('[data-hero-travel-distance]');
          if (distEl) {
            const distStr = distKm < 1
              ? `${Math.round(distKm * 1000)}m`
              : `${distKm.toFixed(1).replace('.0', '').replace('.', ',')}km`;
            const anchorLabel = anchor?.source === 'GPS'
              ? 'vị trí của bạn'
              : (anchor?.label ? `mốc ${anchor.label}` : 'điểm tìm kiếm');
            distEl.textContent = `${distStr} từ ${anchorLabel} theo đường đi`;
          }
        }
      }
    }
  }
}

async function syncFullMap(hero, nearbyOthers, onSelectPlace) {
  const slot = document.getElementById('fullInteractiveMap');
  const allPlaces = [hero, ...(nearbyOthers || [])].filter((p) => p && validCoord(p.latitude, p.longitude));
  if (!slot || !allPlaces.length) return;

  const ml = await waitForMapLibre();
  if (!ml) return showMapError(slot, 'Không tải được thư viện bản đồ.');
  if (!slot.isConnected) return;

  if (!fullStageEl) {
    fullStageEl = document.createElement('div');
    fullStageEl.className = 'live-map-stage';
  }
  if (slot.firstElementChild !== fullStageEl) {
    slot.replaceChildren(fullStageEl);
  }
  slot.closest('.interactive-map-box')?.classList.add('has-live-map');

  if (!fullMap) {
    const style = await resolveMapStyle();
    if (!slot.isConnected) return;
    fullMap = new ml.Map({
      container: fullStageEl,
      style,
      center: [Number(allPlaces[0].longitude), Number(allPlaces[0].latitude)],
      zoom: 14.5,
      attributionControl: false,
      dragRotate: false
    });
    fullMap.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
    await new Promise((resolve) => {
      if (fullMap.loaded()) return resolve();
      fullMap.once('load', resolve);
      setTimeout(resolve, 1800);
    });
    fullReady = true;
  } else {
    fullMap.resize();
  }

  if (!fullReady || !slot.isConnected) return;

  const anchor = allPlaces[0].searchAnchor;
  const hasOrigin = validCoord(anchor?.latitude, anchor?.longitude);
  const nextKey = allPlaces.map((p) => `${p.id}:${p.effectiveMinPrice ?? 'np'}`).join('|') +
    `|${hasOrigin ? `${anchor.latitude},${anchor.longitude}` : ''}`;
  if (nextKey === currentFullKey) {
    fullMap.resize();
    return;
  }
  currentFullKey = nextKey;

  for (const m of fullMarkers) m.remove();
  fullMarkers = [];

  const points = [];
  if (hasOrigin) {
    const originLngLat = [Number(anchor.longitude), Number(anchor.latitude)];
    fullMarkers.push(new ml.Marker({ element: createOriginDotElement(), anchor: 'center' }).setLngLat(originLngLat).addTo(fullMap));
    points.push(originLngLat);
  }

  allPlaces.forEach((p, idx) => {
    const lngLat = [Number(p.longitude), Number(p.latitude)];
    points.push(lngLat);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `map-pin-marker is-maplibre-pin ${idx === 0 ? 'selected' : ''}`;
    const priceStr = p.effectiveMinPrice !== null && p.effectiveMinPrice !== undefined ? formatK(p.effectiveMinPrice) : 'Goong';
    btn.textContent = `🍴 ${String(p.name || '').split('-')[0].trim()} · ${priceStr}`;
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onSelectPlace?.(p.id);
    });
    fullMarkers.push(new ml.Marker({ element: btn, anchor: 'bottom' }).setLngLat(lngLat).addTo(fullMap));
  });

  if (hasOrigin) {
    setRouteLine(fullMap, []);
    fetchRouteCoordinates(anchor, allPlaces[0]).then((coords) => {
      if (coords && currentFullKey === nextKey && fullMap) setRouteLine(fullMap, coords);
    });
  } else {
    setRouteLine(fullMap, []);
  }

  fitPoints(fullMap, ml, points, { top: 56, bottom: 48, left: 56, right: 56 });
}

export function syncViewportMaps(appState, { onSelectPlace } = {}) {
  if (appState.step !== 'RESULTS' || !appState.searchResults?.heroRestaurant) return;
  const { heroRestaurant, nearbyOthers } = appState.searchResults;
  const full = appState.viewMode === 'map';
  const element = document.getElementById(full ? 'fullInteractiveMap' : 'heroLiveMinimap');
  const pending = full ? syncFullMap(heroRestaurant, nearbyOthers, onSelectPlace) : syncHeroMinimap(heroRestaurant);
  void pending.catch((error) => showMapError(element, error.message));
}

function showMapError(element, message) {
  if (!element?.isConnected) return;
  const note = document.createElement('p');
  note.textContent = message;
  note.setAttribute('role', 'alert');
  element.replaceChildren(note);
}

export async function mountDirectionsModalMap(containerEl, origin, dest, encodedPolyline = null) {
  if (modalMap) {
    modalMap.remove();
    modalMap = null;
  }
  if (!containerEl || !validCoord(dest?.latitude, dest?.longitude)) return;
  const ml = await waitForMapLibre();
  if (!ml) return showMapError(containerEl, 'Không tải được thư viện bản đồ.');
  if (!containerEl.isConnected) return;

  const style = await resolveMapStyle().catch((error) => {
    showMapError(containerEl, error.message);
    return null;
  });
  if (!style || !containerEl.isConnected) return;

  const destLngLat = [Number(dest.longitude), Number(dest.latitude)];
  const map = new ml.Map({
    container: containerEl,
    style,
    center: destLngLat,
    zoom: 15,
    attributionControl: false,
    dragRotate: false
  });
  modalMap = map;

  await new Promise((resolve) => {
    if (map.loaded()) return resolve();
    map.once('load', resolve);
    setTimeout(resolve, 1800);
  });
  if (modalMap !== map || !containerEl.isConnected) return;

  new ml.Marker({ element: createDestPinElement(String(dest.name || '').split('-')[0].trim().slice(0, 24)), anchor: 'bottom' })
    .setLngLat(destLngLat)
    .addTo(map);

  const points = [destLngLat];
  if (validCoord(origin?.latitude, origin?.longitude)) {
    const originLngLat = [Number(origin.longitude), Number(origin.latitude)];
    new ml.Marker({ element: createOriginDotElement(), anchor: 'center' }).setLngLat(originLngLat).addTo(map);
    points.unshift(originLngLat);
  }

  const decoded = decodePolyline(encodedPolyline);
  const line = decoded.length >= 2 ? decoded : [];
  setRouteLine(map, line);
  fitPoints(map, ml, line.length >= 2 ? line : points, { top: 42, bottom: 32, left: 42, right: 42 });
}
