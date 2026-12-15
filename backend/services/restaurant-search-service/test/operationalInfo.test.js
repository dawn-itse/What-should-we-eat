const test = require('node:test');
const assert = require('node:assert/strict');
const { operationalView } = require('../src/operationalInfo');
const { createMysqlRepository } = require('../src/repositories/mysqlRepository');

const slot = (weekday, open_time, close_time) => ({ weekday, open_time, close_time });
const view = (hours, now, fields = {}) => operationalView(fields, hours, new Date(now));

test('nhiều ca tính theo ngày địa phương và chỉ báo sắp mở trong 60 phút', () => {
  const monday = [slot(1, '06:00', '11:00'), slot(1, '17:00', '22:00')];
  assert.equal(view(monday, '2026-11-30T07:00:00+07:00').openUntil, '11:00');
  assert.equal(view(monday, '2026-11-30T11:00:00+07:00').opening_status, 'CLOSED');
  assert.equal(view(monday, '2026-11-30T15:59:00+07:00').opening_status, 'CLOSED');
  const soon = view(monday, '2026-11-30T09:00:00Z');
  assert.equal(soon.opening_status, 'OPENING_SOON');
  assert.equal(soon.next_open_time, '17:00');
  assert.equal(view(monday, '2026-11-30T17:00:00+07:00').openUntil, '22:00');
});

test('ca qua đêm qua ranh giới tuần và nối với ca đầu ngày', () => {
  const schedule = [slot(7, '18:00', '02:00'), slot(1, '01:30', '04:00')];
  const sunday = view(schedule, '2026-11-29T23:00:00+07:00');
  assert.equal(sunday.opening_status, 'OPEN');
  assert.equal(sunday.openUntil, '04:00');
  assert.equal(view(schedule, '2026-11-29T18:00:00Z').opening_status, 'OPEN');
  assert.equal(view(schedule, '2026-11-30T04:00:00+07:00').opening_status, 'CLOSED');
});

test('lịch 24h, tạm nghỉ có hạn, đóng vĩnh viễn và dữ liệu chưa biết', () => {
  const monday = [slot(1, '00:00', '00:00')];
  const now = '2026-11-30T10:00:00+07:00';
  assert.equal(view(monday, now).openUntil, '24:00');
  assert.equal(view([], now).opening_status, 'UNKNOWN');
  assert.equal(view([], now).has_parking, null);
  assert.equal(view([], now, { has_parking: 0 }).has_parking, false);
  const closedUntil = '2026-11-30T03:30:00Z';
  assert.equal(view(monday, now, { temp_closed_until: closedUntil }).opening_status, 'TEMPORARILY_CLOSED');
  const reopened = view(monday, closedUntil, { temp_closed_until: closedUntil, temp_closed_reason: 'Sửa chữa' });
  assert.equal(reopened.opening_status, 'OPEN');
  assert.equal(reopened.temp_closed_reason, null);
  assert.equal(view(monday, now, { visibility_status: 'CLOSED' }).opening_status, 'CLOSED');
});

test('kho MySQL đọc ca TIME cùng thông tin quán và giữ NULL từ LEFT JOIN', async () => {
  const open = { restaurant_id: 'r1', has_parking: 0, capacity: 12, visibility_status: 'PUBLISHED' };
  const unknown = { restaurant_id: 'r2', has_parking: null, capacity: null, visibility_status: 'PUBLISHED' };
  const repository = createMysqlRepository({
    pool: {
      async query(sql, params) {
        assert.match(sql, /LEFT JOIN restaurant_hours/);
        assert.deepEqual(params, [['r1', 'r2']]);
        return [[
          { ...open, ...slot(7, '18:00:00', '02:00:00') },
          { ...open, ...slot(1, '07:00:00', '11:00:00') },
          { ...unknown, ...slot(null, null, null) }
        ]];
      }
    }
  });
  const entries = await repository.listOperationalInfo(['r1', 'r2']);
  const timestamp = new Date('2026-11-30T01:00:00+07:00');
  const first = entries.get('r1');
  const actual = operationalView(first.restaurant, first.hours, timestamp);
  assert.equal(actual.openUntil, '02:00');
  assert.equal(actual.has_parking, false);
  assert.deepEqual(actual.hours, [slot(1, '07:00', '11:00'), slot(7, '18:00', '02:00')]);
  const second = entries.get('r2');
  assert.equal(operationalView(second.restaurant, second.hours, timestamp).opening_status, 'UNKNOWN');
});
