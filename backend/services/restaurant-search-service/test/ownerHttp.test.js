const assert = require('node:assert/strict');
const test = require('node:test');
const { once } = require('node:events');
const { mkdtemp, readdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setup, emptySeed, addRestaurant, CENTER, silentLogger } = require('./helpers');
const { createRestaurantSearchApp } = require('../src/app');
const { createCatalogAdminService } = require('../src/admin/catalogAdminService');
const { createOwnerApplications } = require('../src/owner/applications');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRQAAAABJRU5ErkJggg==', 'base64');
const admin = 'admin-1';
const owner = 'owner-1';
const another = 'user-2';

async function fixture(t) {
  const uploadDir = await mkdtemp(join(tmpdir(), 'angiday-owner-'));
  t.after(() => rm(uploadDir, { recursive: true }));
  const seed = emptySeed();
  const values = { branches: [[CENTER.lat, CENTER.lng, true]], items: [['Phở bò', 45000]] };
  const restaurantId = addRestaurant(seed, { ...values, name: 'Quán nhận đơn' });
  const anotherId = addRestaurant(seed, { ...values, name: 'Quán thứ hai' });
  const { repository, dishText, service } = await setup({ seed });
  const authClient = {
    async session(cookie, role) {
      if ((role === 'ADMIN' && cookie === admin) || (role === 'USER' && [owner, another].includes(cookie))) {
        return { role, user_id: cookie, account_status: 'ACTIVE' };
      }
      return null;
    }
  };
  let timestamp = new Date('2026-12-03T01:00:00Z');
  const context = {
    authClient, repository, uploadDir, dishText, service, internalToken: 'test-token',
    catalogAdmin: createCatalogAdminService({ repository, dishText, now: () => timestamp }),
    ownerApplications: createOwnerApplications({ repository, uploadDir })
  };
  const server = createRestaurantSearchApp(async () => context, silentLogger).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const request = (path, { method = 'GET', actor, body, headers = {} } = {}) => fetch(
    `http://127.0.0.1:${server.address().port}${path}`,
    {
      method,
      headers: {
        ...(actor && { Cookie: actor }),
        ...(path.startsWith('/api/internal/') && { 'X-Internal-Token': 'test-token' }),
        ...(body && !(body instanceof FormData) && { 'Content-Type': 'application/json' }),
        ...headers
      },
      ...(body && { body: body instanceof FormData ? body : JSON.stringify(body) })
    }
  );
  return {
    request, uploadDir, restaurantId, anotherId, menuItems: seed.menu_item,
    setNow(value) { timestamp = new Date(value); }
  };
}

function application(restaurantId, image = PNG) {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    restaurant_id: restaurantId, owner_display_name: 'Minh Quân', phone: '0900000000', id_number: '012345678901'
  })) form.set(key, value);
  for (const key of ['license', 'id']) form.set(key, new Blob([image], { type: 'image/png' }), 'client-filename.png');
  return form;
}

const mine = '/api/v1/owner/applications/mine';
const apply = '/api/v1/owner/applications';
const adminApplications = '/api/internal/v1/owner-applications';

test('giới hạn upload, che CCCD, bảo vệ ảnh và xử lý tranh chấp hai đơn', async (t) => {
  const { request, restaurantId, anotherId, uploadDir } = await fixture(t);
  const submit = (actor, body, headers) => request(apply, { method: 'POST', actor, body, headers });
  assert.equal((await submit(undefined, application(restaurantId), { 'X-User-Id': owner })).status, 401);
  assert.equal((await submit(owner, application(restaurantId, Buffer.from('<svg></svg>')))).status, 415);

  const oversized = application(restaurantId);
  oversized.set('license', new Blob([Buffer.alloc(3 * 1024 * 1024 + 1)], { type: 'image/png' }), 'too-big.png');
  assert.equal((await submit(owner, oversized)).status, 413);
  assert.deepEqual(await readdir(uploadDir), []);

  const competing = await Promise.all([submit(owner, application(restaurantId)), submit(another, application(restaurantId))]);
  assert.deepEqual(competing.map((response) => response.status).sort(), [201, 409]);
  const winner = competing[0].status === 201 ? owner : another;
  const stranger = winner === owner ? another : owner;
  const { data: row } = await competing.find((response) => response.status === 201).json();
  assert.equal(row.user_id, winner);
  assert.equal(row.id_number_masked, '****8901');
  assert.equal(Object.hasOwn(row, 'id_file'), false);
  assert.equal((await readdir(uploadDir)).length, 2);
  assert.equal((await submit(winner, application(anotherId))).status, 409);
  assert.equal((await readdir(uploadDir)).length, 2);
  assert.deepEqual((await (await request(mine, { actor: stranger })).json()).data.applications, []);
  assert.equal((await request(`${apply}/${row.application_id}/files/id`, { actor: stranger })).status, 403);
  const photo = await request(`${apply}/${row.application_id}/files/id`, { actor: winner });
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('content-type'), 'image/png');
  assert.match(photo.headers.get('cache-control'), /no-store/);
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), PNG);
  const adminPhoto = await request(`${adminApplications}/${row.application_id}/files/license`, { actor: admin });
  assert.equal(adminPhoto.status, 200);
  await adminPhoto.body.cancel();

  const decision = (action, body = {}) => request(`${adminApplications}/${row.application_id}/${action}`, { method: 'POST', actor: admin, body });
  const results = await Promise.all([decision('approve'), decision('reject', { reject_reason: 'Ảnh giấy phép bị mờ' })]);
  assert.deepEqual(results.map((response) => response.status).sort(), [200, 409]);
  const { data: reviewed } = await results.find((response) => response.status === 200).json();
  assert.equal(reviewed.reviewed_by, admin);
  assert.ok(reviewed.reviewed_at);
  const rest = await request(`/api/internal/v1/restaurants/${restaurantId}`);
  assert.equal((await rest.json()).data.owner_user_id, reviewed.status === 'APPROVED' ? winner : null);
});

test('chủ quán chỉ sửa quán mình, giá đúng món và chỉ mở lại quán do mình đóng', async (t) => {
  const { request, restaurantId, anotherId, menuItems, setNow } = await fixture(t);
  const applicationResponse = await request(apply, { method: 'POST', actor: owner, body: application(restaurantId) });
  const { data: row } = await applicationResponse.json();
  assert.equal((await request(`${adminApplications}/${row.application_id}/approve`, { method: 'POST', actor: admin, body: {} })).status, 200);
  const base = '/api/v1/owner/restaurants';
  const owned = (await (await request(base, { actor: owner })).json()).data.restaurants;
  assert.deepEqual(owned.map((rest) => rest.restaurant_id), [restaurantId]);
  const manage = (id, endpoint, body, method = 'PATCH') => request(`${base}/${id}/${endpoint}`, { method, actor: owner, body });
  assert.equal((await manage(anotherId, 'operational-info', { capacity: 15 })).status, 403);
  const price = (item) => manage(restaurantId, `menu-items/${item.menu_item_id}/price`, { min_price: 49000 });
  assert.equal((await price(menuItems[1])).status, 403);
  const updatedPrice = await price(menuItems[0]);
  assert.equal((await updatedPrice.json()).data.menu_item.current_price.source_type, 'OWNER');
  assert.equal((await (await price(menuItems[0])).json()).data.changed, false);

  const operations = await manage(restaurantId, 'operational-info', {
    has_parking: false, capacity: 15, phone: '0901112222', description: 'Phở bò',
    hours: [{ weekday: 4, open_time: '00:00', close_time: '00:00' }],
    temp_closed_until: '2026-12-03T02:00:00Z', temp_closed_reason: 'Bảo trì'
  });
  assert.equal(operations.status, 200);
  const publicView = async () => (await (await request(`/api/v1/restaurants/${restaurantId}/menu`)).json()).data.restaurant;
  assert.equal((await publicView()).opening_status, 'TEMPORARILY_CLOSED');
  setNow('2026-12-03T02:00:00Z');
  assert.equal((await publicView()).opening_status, 'OPEN');
  const visibility = (visibility_status) => manage(restaurantId, 'status', { visibility_status }, 'POST');
  assert.equal((await visibility('CLOSED')).status, 200);
  assert.equal((await request(`/api/v1/restaurants/${restaurantId}/menu`)).status, 404);
  assert.equal((await visibility('PUBLISHED')).status, 200);
  await request(`/api/internal/v1/restaurants/${restaurantId}/status`, {
    method: 'POST', actor: admin, body: { visibility_status: 'CLOSED', acted_by: admin }
  });
  assert.equal((await visibility('PUBLISHED')).status, 403);
});
