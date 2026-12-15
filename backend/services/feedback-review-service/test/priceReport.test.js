const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { createFeedbackRouter } = require('../src/index');
const { createMemoryFeedbackStore } = require('../src/store');

test('báo giá lưu mã quán từ món trong catalog khi chạy bằng kho bộ nhớ', async (t) => {
  const menuItem = { menu_item_id: randomUUID(), restaurant_id: randomUUID(), status: 'ACTIVE', name: 'Phở bò' };
  const user = { user_id: randomUUID(), role: 'USER', account_status: 'ACTIVE', display_name: 'Người dùng' };
  const store = createMemoryFeedbackStore();
  const catalog = {
    async getMenuItemWithPrice(id) {
      assert.equal(id, menuItem.menu_item_id);
      return { menuItem, currentAssertion: null };
    },
    async batchLookup() {
      return {
        menuItems: new Map([[menuItem.menu_item_id, menuItem]]),
        restaurants: new Map(), priceAssertions: new Map(), currentPrices: new Map()
      };
    }
  };
  const auth = {
    async session(cookie, role) { return cookie === 'user-session' && role === 'USER' ? user : null; },
    async users() { return new Map([[user.user_id, user]]); }
  };
  const app = express();
  app.use(createFeedbackRouter({ store, catalog, auth }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const submit = (details = {}) => fetch(`http://127.0.0.1:${server.address().port}/api/v1/price-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: 'user-session' },
    body: JSON.stringify({ menu_item_id: menuItem.menu_item_id, observed_price: 30000, ...details })
  });
  const mismatch = await submit({ restaurant_id: randomUUID() });
  assert.equal(mismatch.status, 400);
  await mismatch.body.cancel();
  const response = await submit();
  assert.equal(response.status, 201);
  const { data } = await response.json();
  assert.equal(data.restaurant_id, menuItem.restaurant_id);
  assert.equal((await store.findPriceReport(data.price_report_id)).restaurant_id, menuItem.restaurant_id);
});
