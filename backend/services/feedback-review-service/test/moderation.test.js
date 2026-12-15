const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const test = require('node:test');
const express = require('express');
const { canModerate, operationalPayload } = require('../src/moderation');
const { createMemoryFeedbackStore } = require('../src/store');
const { createFeedbackRouter } = require('../src/index');

const regularTypes = ['WRONG_PRICE', 'MISSING_PRICE', 'RESTAURANT_CORRECTION', 'MENU_CORRECTION', 'OPERATIONAL_INFO_REPORT'];
const adminTypes = ['CLOSED_REPORT', 'NEW_RESTAURANT'];
const owner = { role: 'USER', user_id: randomUUID(), account_status: 'ACTIVE' };
const other = { ...owner, user_id: randomUUID() };
const admin = { ...owner, role: 'ADMIN', user_id: randomUUID() };

test('ma trận quyền cho từng loại phản hồi, chủ quán hiện tại, người khác và Admin', () => {
  for (const type of [...regularTypes, ...adminTypes]) {
    assert.equal(canModerate(admin, type, owner.user_id), true, type);
    assert.equal(canModerate(admin, type, null), true, type);
    assert.equal(canModerate(owner, type, owner.user_id), regularTypes.includes(type), type);
    assert.equal(canModerate(owner, type, null), false, type);
    assert.equal(canModerate(other, type, owner.user_id), false, type);
  }
});

test('báo cáo vận hành kiểm tra trạng thái đỗ xe, ca trùng và yêu cầu có nội dung thay đổi', () => {
  const slot = { weekday: 5, open_time: '17:00', close_time: '02:00' };
  assert.deepEqual(operationalPayload({ parking: false, hours: [slot] }), { has_parking: false, hours: [slot] });
  assert.throws(() => operationalPayload({ hours: [slot, slot] }), /trùng/);
  assert.throws(() => operationalPayload({ note: 'Chưa có đề xuất cụ thể' }), /Cần đề xuất/);
  assert.throws(() => operationalPayload({ parking: 'false' }), /Chỗ đỗ xe/);
  assert.throws(() => operationalPayload({ hours: [{ ...slot, open_time: '24:00' }] }), /HH:mm/);
});

test('hàng đợi theo chủ hiện tại, báo đóng cửa chỉ đọc, giới hạn đơn chờ và audit đúng người duyệt', async (t) => {
  const store = createMemoryFeedbackStore();
  const restaurantId = randomUUID();
  const restaurantOwners = new Map([[restaurantId, owner.user_id]]);
  let applied;
  const catalog = {
    async getRestaurant(id) { return { restaurant_id: id, visibility_status: 'PUBLISHED' }; },
    async getRestaurantOwners(ids) { return new Map(ids.map((id) => [id, restaurantOwners.get(id) ?? null])); },
    async batchLookup() { return { restaurants: new Map(), menuItems: new Map(), priceAssertions: new Map(), currentPrices: new Map() }; },
    async applyOperationalReport(id, fields, actor) {
      applied = { id, fields, actor };
      return { before: { has_parking: null }, after: fields };
    }
  };
  const actors = { owner, other, admin };
  const auth = {
    async session(cookie, role) { return actors[cookie]?.role === role ? actors[cookie] : null; },
    async users() { return new Map(); }
  };
  const app = express();
  app.use(createFeedbackRouter({ store, catalog, auth }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const request = (path, actor, body) => fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Cookie: actor, 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) })
  });
  const sendReport = (type, payload = { note: 'Báo cáo' }) => request('/contributions', 'other', {
    restaurant_id: restaurantId, contribution_type: type, payload
  });
  const submissions = await Promise.all(Array.from({ length: 2 }, () => sendReport('OPERATIONAL_INFO_REPORT', { parking: true })));
  assert.deepEqual(submissions.map((r) => r.status).sort(), [201, 409]);
  const op = (await submissions.find((r) => r.status === 201).json()).data;
  const closed = (await (await sendReport('CLOSED_REPORT')).json()).data;
  assert.equal((await sendReport('RESTAURANT_CORRECTION', { openUntil: '22:00', note: 'cũ' })).status, 400);
  assert.equal((await request(`/contributions/${closed.contribution_id}/reject?portal=owner`, 'owner', {})).status, 403);
  assert.equal((await request(`/contributions/${op.contribution_id}/reject?portal=owner`, 'other', {})).status, 403);
  const queue = async (path, actor) => (await (await request(path, actor)).json()).data;
  const own = await queue('/owner/reports', 'owner');
  assert.equal(own.contributions.find((row) => row.contribution_id === closed.contribution_id).read_only, true);
  const adminQueue = await queue('/contributions', 'admin');
  assert.ok(adminQueue.some((row) => row.contribution_id === closed.contribution_id));
  assert.ok(!adminQueue.some((row) => row.contribution_id === op.contribution_id));
  assert.ok((await queue('/contributions?scope=all', 'admin')).some((row) => row.contribution_id === op.contribution_id));

  const approved = await request(`/contributions/${op.contribution_id}/approve?portal=owner`, 'owner', {});
  assert.equal(approved.status, 200);
  assert.deepEqual(applied, { id: restaurantId, fields: { has_parking: true }, actor: owner });
  const [audit] = await store.listAuditEvents({ action: 'APPLY_OPERATIONAL_INFO_REPORT' });
  assert.equal(audit.actor_user_id, owner.user_id);
  const correction = (await (await sendReport('MENU_CORRECTION')).json()).data;
  restaurantOwners.delete(restaurantId);
  assert.ok((await queue('/contributions', 'admin')).some((row) => row.contribution_id === correction.contribution_id));
  assert.equal((await queue('/owner/reports', 'owner')).contributions.length, 0);
  assert.equal((await request(`/contributions/${correction.contribution_id}/reject?portal=owner`, 'owner', {})).status, 403);
  assert.equal((await request(`/contributions/${correction.contribution_id}/reject?portal=admin`, 'admin', {})).status, 200);
});
