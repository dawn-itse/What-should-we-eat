const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const test = require('node:test');
const express = require('express');
const { createGatewayApp } = require('../api-gateway/src/index');
const { createAuthRouter } = require('../services/auth-service/src/index');
const { openAuthClient } = require('../lib/auth-client');
const { createFeedbackRouter } = require('../services/feedback-review-service/src/index');
const { createMemoryFeedbackStore } = require('../services/feedback-review-service/src/store');
const { openCatalogClient } = require('../services/feedback-review-service/src/catalog');
const { createRestaurantSearchApp } = require('../services/restaurant-search-service/src/app');
const { createCatalogAdminService } = require('../services/restaurant-search-service/src/admin/catalogAdminService');
const { createVisitIntents } = require('../services/restaurant-search-service/src/visitIntents');
const { setup, emptySeed, addRestaurant } = require('../services/restaurant-search-service/test/helpers');

async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

function actor(role) {
  const user_id = randomUUID();
  const token = randomBytes(32).toString('base64url');
  return {
    tokenHash: createHash('sha256').update(token).digest('hex'),
    cookie: `mgd_${role.toLowerCase()}_session=${token}`,
    session: { user_id, role, email: `${user_id}@example.test`, display_name: 'Tài khoản thử', account_status: 'ACTIVE',
      expires_at: new Date(Date.now() + 60_000) }
  };
}

function mount(router) {
  return express().use(router);
}

test('hợp đồng Gateway → Search/Feedback → Auth: lượt đến, chặn truy cập trái quyền và tự chuyển phản hồi khi đổi chủ', async (t) => {
  const owner = actor('USER');
  const diner = actor('USER');
  const admin = actor('ADMIN');
  const actors = [owner, diner, admin];
  const authUrl = await listen(t, mount(createAuthRouter({
    async findSession(hash, role) {
      return actors.find((entry) => entry.tokenHash === hash && entry.session.role === role)?.session;
    },
    async findUsersByIds(ids) {
      return actors.filter(({ session }) => ids.includes(session.user_id)).map(({ session }) => ({
        user_id: session.user_id, display_name: session.display_name
      }));
    }
  })));
  const token = 'service-token-for-http-contract-test';
  const authClient = openAuthClient(authUrl);
  const seed = emptySeed();
  addRestaurant(seed, { name: 'Quán thử hợp đồng', branches: [], verified: true });
  const restaurantId = randomUUID();
  Object.assign(seed.restaurant[0], { restaurant_id: restaurantId, owner_user_id: owner.session.user_id });
  seed.restaurant_hours = Array.from({ length: 7 }, (_, i) =>
    ({ restaurant_id: restaurantId, weekday: i + 1, open_time: '00:00', close_time: '00:00' }));
  const { repository, dishText, service } = await setup({ seed });
  const context = {
    authClient, repository, service, dishText, internalToken: token,
    catalogAdmin: createCatalogAdminService({ repository, dishText }),
    visitIntents: createVisitIntents({ repository })
  };
  const searchUrl = await listen(t, createRestaurantSearchApp(async () => context));
  const store = createMemoryFeedbackStore();
  const feedbackUrl = await listen(t, mount(createFeedbackRouter({
    store, authUrl, catalog: openCatalogClient({ baseUrl: searchUrl, internalToken: token, fallback: 'none' })
  })));
  const gatewayUrl = await listen(t, createGatewayApp({
    services: { auth: authUrl, search: searchUrl, feedback: feedbackUrl },
    serveFrontend: false, internalToken: token, cookieSecure: false
  }));
  async function call(path, code, { who, body, method = 'GET', headers = {} } = {}) {
    const response = await fetch(gatewayUrl + '/api/v1' + path, {
      method, headers: { ...headers, ...(who && { Cookie: who.cookie }),
        ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) })
    });
    const payload = await response.json();
    assert.equal(response.status, code, JSON.stringify(payload));
    return payload.data;
  }

  await call('/visit-intents', 401, {
    method: 'POST', headers: { 'X-User-Id': owner.session.user_id }, body: { restaurant_id: restaurantId, travel_minutes: 5, dwell_minutes: 30 }
  });
  const intent = await call('/visit-intents', 201, {
    method: 'POST', who: diner, body: { restaurant_id: restaurantId, travel_minutes: 5, dwell_minutes: 30 }
  });
  const counts = await call(`/visit-intents/counts?id=${restaurantId}&id=${restaurantId}&id=${randomUUID()}`, 200);
  assert.deepEqual(counts, [{ restaurant_id: restaurantId, count: 1, can_confirm: true }]);
  const activityPath = `/owner/restaurants/${restaurantId}/visit-activity`;
  await call(activityPath, 403, { who: diner, headers: { 'X-User-Id': owner.session.user_id } });
  await call(activityPath, 403, { who: admin });
  const activity = await call(activityPath, 200, { who: owner });
  assert.equal(activity.en_route, 1);
  assert.equal(activity.arrival_buckets[0].count, 1);
  assert.equal(Object.hasOwn(activity, 'user_id'), false);
  await call(`/visit-intents/${intent.intent_id}/complete`, 404, { method: 'POST', who: owner });

  const report = await call('/contributions', 201, {
    method: 'POST', who: diner,
    body: { restaurant_id: restaurantId, contribution_type: 'OPERATIONAL_INFO_REPORT', payload: { parking: true } }
  });
  async function approve(who, code, portal) {
    return call(`/contributions/${report.contribution_id}/approve?portal=${portal}`, code, { method: 'POST', who, body: {} });
  }
  assert.ok((await call('/owner/reports', 200, { who: owner })).contributions.some((row) => row.contribution_id === report.contribution_id));
  await approve(diner, 403, 'owner');
  await approve(owner, 200, 'owner');
  const menu = await call(`/restaurants/${restaurantId}/menu`, 200);
  assert.equal(menu.restaurant.has_parking, true);
  assert.equal(Object.hasOwn(menu.restaurant, 'owner_user_id'), false);
  assert.equal((await store.listAuditEvents({ entityId: report.contribution_id }))[0].actor_user_id, owner.session.user_id);

  await call(`/admin/restaurants/${restaurantId}/operational-info`, 200, {
    method: 'PATCH', who: admin, headers: { 'X-Report-Reviewer-Id': diner.session.user_id, 'X-Report-Reviewer-Role': 'USER' },
    body: { has_parking: false }
  });
  const pending = await call('/contributions', 201, {
    method: 'POST', who: diner, body: { restaurant_id: restaurantId, contribution_type: 'CLOSED_REPORT', payload: { note: 'Đóng cửa' } }
  });
  const readOnly = (await call('/owner/reports', 200, { who: owner })).contributions.find((row) => row.contribution_id === pending.contribution_id);
  assert.equal(readOnly.read_only, true);
  await repository.transaction((tx) => tx.updateRestaurant(restaurantId, { owner_user_id: null }));
  await call(activityPath, 403, { who: owner });

  const reviewable = await call('/contributions', 201, {
    method: 'POST', who: diner, body: { restaurant_id: restaurantId, contribution_type: 'OPERATIONAL_INFO_REPORT', payload: { parking: true } }
  });
  assert.ok((await call('/contributions', 200, { who: admin })).some((row) => row.contribution_id === reviewable.contribution_id));
  await call(`/contributions/${reviewable.contribution_id}/approve?portal=owner`, 403, { method: 'POST', who: owner, body: {} });
  await call(`/contributions/${reviewable.contribution_id}/approve?portal=admin`, 200, { method: 'POST', who: admin, body: {} });
});
