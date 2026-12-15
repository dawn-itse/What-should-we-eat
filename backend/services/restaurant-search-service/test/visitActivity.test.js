const assert = require('node:assert/strict');
const test = require('node:test');
const { addRestaurant, CENTER, emptySeed, setup, fakeGeo } = require('./helpers');
const { createSearchService } = require('../src/searchService');
const { createVisitIntents } = require('../src/visitIntents');
const { parseSearchRequest } = require('../src/validation');
const { pruneVisits } = require('../src/visitMaintenance');
const { createActorRateLimit } = require('../src/owner/rateLimit');

const now = new Date('2026-12-03T18:30:00Z');
const dateAt = (minutes) => new Date(now.getTime() + minutes * 60_000);
const slot = (restaurant_id) => ({ restaurant_id, weekday: 4, open_time: '17:00', close_time: '05:00' });
const visit = (restaurant_id, intent_id, arrival = 0, expiry = 180, status = 'ACTIVE') => ({
  restaurant_id, intent_id, arrival_at: dateAt(arrival), expires_at: dateAt(expiry), status,
  user_id: intent_id, created_at: dateAt(-20), dwell_minutes: 30
});

test('ít người nhất phân trang toàn bộ kết quả, hòa số đếm dùng khoảng cách, lượt cũ và giờ nghỉ không được đếm', async () => {
  const seed = emptySeed();
  const ids = Array.from({ length: 6 }, (_, index) => addRestaurant(seed, {
    name: `Quán ${index}`, branches: [[CENTER.lat + (index + 1) / 1000, CENTER.lng, true]],
    items: [['Phở bò', 45000]]
  }));
  const [crowded, nearZero, farZero, one, resting, closedHours] = ids;
  seed.restaurant.find((row) => row.restaurant_id === resting).temp_closed_until = dateAt(30);
  seed.restaurant_hours = [
    ...ids.slice(0, 5).map(slot),
    { restaurant_id: closedHours, weekday: 4, open_time: '05:00', close_time: '12:00' }
  ];
  seed.visit_intent = [
    visit(crowded, 'v1'), visit(crowded, 'v2'), visit(one, 'v3'), visit(resting, 'v4'), visit(closedHours, 'v5'),
    visit(nearZero, 'v6', -30, 0), visit(farZero, 'v7', -5, 60, 'COMPLETED')
  ];
  const { repository, dishText } = await setup({ seed });
  const geoClient = fakeGeo();
  const service = createSearchService({ repository, geoClient, dishText, now: () => now });
  async function page(offset) {
    const request = parseSearchRequest({
      dish: 'Phở bò', max_price: 50000, radius_km: 3, sort_by: 'least_busy',
      anchor: { source: 'GPS', ...CENTER }, limit: 2, offset
    }, dishText);
    const result = await service.search(request);
    assert.equal(result.meta.total_matched, 6);
    assert.equal(result.meta.next_offset, offset < 4 ? offset + 2 : null);
    return result.results.map((row) => [row.restaurant_id, row.visit_intent_count]);
  }
  assert.deepEqual(await page(0), [[nearZero, 0], [farZero, 0]]);
  assert.deepEqual(await page(2), [[resting, 0], [closedHours, 0]]);
  assert.deepEqual(await page(4), [[one, 1], [crowded, 2]]);
  assert.deepEqual(await page(6), []);
  assert.equal(geoClient.calls.autocomplete, 0);
});

test('bảng lượt đến chia đúng ranh giới 15 phút và chỉ chủ hiện tại được xem', async () => {
  const seed = emptySeed();
  const id = addRestaurant(seed, { name: 'Quán', branches: [] });
  const otherId = addRestaurant(seed, { name: 'Quán khác', branches: [] });
  seed.restaurant[0].owner_user_id = 'owner';
  seed.restaurant_hours = [slot(id), slot(otherId)];
  seed.visit_intent = [-5, 0, 1, 15, 16, 30, 31, 45, 46, 60, 61].map((minute, i) => visit(id, `v${i}`, minute));
  seed.visit_intent.push(visit(id, 'expired', -60, 0), visit(id, 'cancelled', 5, 15, 'CANCELLED'), visit(otherId, 'other', 20));
  const { repository } = await setup({ seed });
  const service = createVisitIntents({ repository, now: () => now });
  const activity = await service.ownerActivity('owner', id);
  assert.equal(activity.en_route, 9);
  assert.equal(activity.at_restaurant, 2);
  assert.equal(activity.arriving_in_next_hour, 8);
  assert.deepEqual(activity.arrival_buckets.map((item) => item.count), [2, 2, 2, 2]);
  await assert.rejects(service.ownerActivity('other', id), { code: 'RESTAURANT_NOT_OWNED' });
  await repository.transaction((tx) => tx.updateRestaurant(id, { temp_closed_until: dateAt(30) }));
  const inactive = await service.ownerActivity('owner', id);
  assert.equal(inactive.is_open, false);
  assert.equal(inactive.en_route + inactive.at_restaurant, 0);
  await repository.transaction((tx) => tx.updateRestaurant(id, { owner_user_id: 'other' }));
  await assert.rejects(service.ownerActivity('owner', id), { code: 'RESTAURANT_NOT_OWNED' });
});

test('dọn lượt đã hết hạn quá 7 ngày theo lô, giữ lượt mới và lượt còn hiệu lực', async () => {
  const seed = emptySeed();
  const id = addRestaurant(seed, { name: 'Quán', branches: [] });
  const older = -7 * 24 * 60;
  seed.visit_intent = [
    ...Array.from({ length: 501 }, (_, i) => visit(id, `old${i}`, older - 20, older - 1)),
    visit(id, 'recent', older - 20, older), visit(id, 'live', 10, 60)
  ];
  const { repository } = await setup({ seed });
  assert.equal(await pruneVisits(repository, now), 501);
  assert.equal(await pruneVisits(repository, now), 0);
  assert.equal(await repository.transaction((tx) => tx.deleteOldVisits(dateAt(-1), 100)), 1);
  assert.equal(await repository.countActiveVisits(now), 1);
});

test('giới hạn theo mã phiên đã xác thực, trả Retry-After và cho phép lại khi hết phút', () => {
  let timestamp = 0;
  const limiter = createActorRateLimit({ limit: 2, now: () => timestamp });
  function hit(user_id) {
    const response = {
      locals: { actor: { user_id } }, status(code) { this.code = code; return this; },
      set(headers) { this.headers = headers; return this; }, json() { return this; }
    };
    limiter({}, response, () => { response.code = 200; });
    return response;
  }
  assert.equal(hit('owner').code, 200);
  assert.equal(hit('owner').code, 200);
  const blocked = hit('owner');
  assert.equal(blocked.code, 429);
  assert.equal(blocked.headers['Retry-After'], '60');
  assert.equal(hit('other').code, 200);
  timestamp = 60_000;
  assert.equal(hit('owner').code, 200);
});
