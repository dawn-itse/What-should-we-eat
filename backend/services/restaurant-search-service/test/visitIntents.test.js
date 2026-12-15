const assert = require('node:assert/strict');
const test = require('node:test');
const { createVisitIntents } = require('../src/visitIntents');
const { addRestaurant, CENTER, emptySeed, setup } = require('./helpers');

async function fixture(initialTime) {
  const seed = emptySeed();
  const fields = { branches: [[CENTER.lat, CENTER.lng, true]], items: [['Phở bò', 35000]] };
  const first = addRestaurant(seed, { name: 'Quán mở qua đêm', ...fields });
  const second = addRestaurant(seed, { name: 'Quán mở cả ngày', ...fields });
  const unknown = addRestaurant(seed, { name: 'Quán chưa có lịch', ...fields });
  seed.restaurant_hours = [
    { restaurant_id: first, weekday: 4, open_time: '17:30', close_time: '02:00' },
    ...Array.from({ length: 7 }, (_, i) => ({ restaurant_id: second, weekday: i + 1, open_time: '00:00', close_time: '00:00' }))
  ];
  const { repository } = await setup({ seed });
  let clock = new Date(initialTime);
  return {
    service: createVisitIntents({ repository, now: () => clock }), repository, first, second, unknown,
    moveClock(value) { clock = new Date(value); }
  };
}

test('chặn giờ đến sát lúc đóng, cắt thời gian ăn ở cuối ca qua đêm và tự hết hạn', async () => {
  const { service, first, unknown, moveClock } = await fixture('2026-12-03T18:30:00Z');
  await assert.rejects(service.confirm('user', { restaurant_id: unknown, travel_minutes: 0, dwell_minutes: 15 }),
    { code: 'RESTAURANT_NOT_OPEN' });
  await assert.rejects(service.confirm('user', { restaurant_id: first, travel_minutes: 30, dwell_minutes: 15 }),
    { code: 'ARRIVAL_AFTER_CLOSING' });
  const intent = await service.confirm('user', { restaurant_id: first, travel_minutes: 25, dwell_minutes: 30 });
  assert.equal(intent.arrival_at, '2026-12-03T18:55:00.000Z');
  assert.equal(intent.expires_at, '2026-12-03T19:00:00.000Z');
  assert.equal((await service.count(first)).count, 1);
  moveClock('2026-12-03T19:00:00Z');
  assert.deepEqual(await service.count(first), { count: 0, can_confirm: false });
  assert.equal(await service.mine('user'), null);
  await assert.rejects(service.end('user', intent.intent_id, 'COMPLETED'), { code: 'VISIT_INACTIVE' });
});

test('một lượt đang hoạt động mỗi user, phân quyền hoàn thành/hủy và loại trừ quán tạm nghỉ', async () => {
  const { service, repository, first, second, moveClock } = await fixture('2026-12-03T18:30:00Z');
  const body = { restaurant_id: second, travel_minutes: 190, dwell_minutes: 45 };
  await Promise.all([service.confirm('user', body), service.confirm('user', body)]);
  const active = await service.mine('user');
  assert.equal(active.arrival_at, '2026-12-03T20:30:00.000Z');
  assert.equal((await service.count(second)).count, 1);
  await assert.rejects(service.end('different-user', active.intent_id, 'COMPLETED'), { code: 'VISIT_NOT_FOUND' });

  const replacement = await service.confirm('user', { restaurant_id: first, travel_minutes: -10, dwell_minutes: 15 });
  assert.equal(replacement.arrival_at, replacement.created_at);
  assert.equal((await service.count(second)).count, 0);
  assert.equal((await service.count(first)).count, 1);
  assert.equal((await service.end('user', replacement.intent_id, 'COMPLETED')).status, 'COMPLETED');
  assert.equal((await service.count(first)).count, 0);

  const cancelled = await service.confirm('user', body);
  assert.equal((await service.end('user', cancelled.intent_id, 'CANCELLED')).status, 'CANCELLED');
  await service.confirm('user', body);
  await repository.transaction((tx) => tx.updateRestaurant(second, { temp_closed_until: new Date('2026-12-03T18:45:00Z') }));
  assert.deepEqual(await service.count(second), { count: 0, can_confirm: false });
  moveClock('2026-12-03T18:45:00Z');
  assert.equal((await service.count(second)).count, 1);
  await repository.transaction((tx) => tx.updateRestaurant(second, { visibility_status: 'CLOSED' }));
  await assert.rejects(service.confirm('user-2', body), { code: 'RESTAURANT_NOT_OPEN' });
  assert.equal((await service.count(second)).count, 0);
});
