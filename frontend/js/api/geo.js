import { requestData } from './http.js';

export function geoPoint({ latitude, longitude }) {
  return `${latitude},${longitude}`;
}

const geo = (path, options) => requestData('routing-geo-service', path, options);

export async function fetchSearchAreas(signal) {
  const result = await geo('/api/v1/geo/areas', { signal, timeoutMs: 5000 });
  if (!result.ok) return result;
  return { ok: true, data: result.data.map((area) => ({
    ...area,
    anchor_latitude: Number(area.latitude),
    anchor_longitude: Number(area.longitude)
  })) };
}

export async function requestGeo(operation, params, signal) {
  const result = await geo(`/api/geo/${operation}?${new URLSearchParams(params)}`, {
    signal, timeoutMs: operation === 'map-config' ? 4000 : 8000
  });
  if (!result.ok) throw new Error(result.error, { cause: signal?.reason });
  return result.data;
}

export function fetchAdminSearchAreas() {
  return geo('/api/v1/admin/geo/areas');
}

export function saveSearchArea({ areaId, name, shortLabel, address, displayOrder, active, location, latitude, longitude }) {
  const manual = latitude !== '' || longitude !== '';
  if (manual && (latitude === '' || longitude === '')) return Promise.resolve({ ok: false, error: 'Nhập cả vĩ độ và kinh độ.' });
  const coordinates = manual ? { anchor_latitude: Number(latitude), anchor_longitude: Number(longitude), anchor_place_id: null } :
    location ? {
      anchor_latitude: Number(location.latitude), anchor_longitude: Number(location.longitude),
      anchor_place_id: location.provider_place_id
    } : {};
  const path = '/api/v1/admin/geo/areas';
  return geo(areaId ? `${path}/${encodeURIComponent(areaId)}` : path, {
    method: areaId ? 'PATCH' : 'POST',
    body: {
      name, short_label: shortLabel, anchor_address: address,
      display_order: Number(displayOrder), is_active: active, ...coordinates
    }
  });
}
