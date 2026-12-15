const assert = require('node:assert/strict');
const test = require('node:test');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { createFeedbackRouter } = require('../src/index');
const { createMemoryFeedbackStore } = require('../src/store');

test('cả hai đường gửi đánh giá chặn chủ quán, người dùng khác vẫn đăng trực tiếp', async (t) => {
  const ids = { owner: randomUUID(), guest: randomUUID() };
  const restaurant = { restaurant_id: randomUUID(), owner_user_id: ids.owner, visibility_status: 'PUBLISHED' };
  const catalog = {
    async getRestaurant(id, options) {
      assert.equal(id, restaurant.restaurant_id);
      assert.equal(options.verifyOwnership, true);
      return restaurant;
    }
  };
  const auth = {
    async session(cookie, role) {
      if (role !== 'USER' || !ids[cookie]) return null;
      return { role, user_id: ids[cookie], account_status: 'ACTIVE', display_name: cookie };
    },
    async users() { return new Map(); }
  };
  const app = express();
  app.use(createFeedbackRouter({ store: createMemoryFeedbackStore(), catalog, auth }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const submit = (path, actor) => fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: actor },
    body: JSON.stringify({ restaurant_id: restaurant.restaurant_id, rating: 5, body: 'Trải nghiệm tốt.' })
  });
  const direct = await submit('/reviews', 'owner');
  assert.equal(direct.status, 403);
  await direct.body.cancel();
  const nested = await submit(`/restaurants/${restaurant.restaurant_id}/reviews`, 'owner');
  assert.equal(nested.status, 403);
  await nested.body.cancel();
  const created = await submit('/reviews', 'guest');
  assert.equal(created.status, 201);
  assert.equal((await created.json()).data.status, 'PUBLISHED');
});
