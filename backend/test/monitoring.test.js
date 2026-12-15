const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createHash, randomBytes } = require('node:crypto');
const { test } = require('node:test');
const express = require('express');
const { createGatewayApp } = require('../api-gateway/src/index');
const { createAuthRouter } = require('../services/auth-service/src/index');
const { createWeatherRouter } = require('../services/context-weather-service/src/index');
const { createExternalApiUsage } = require('../lib/externalApiUsage');
const { getServiceMetrics } = require('../lib/metrics');

async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('Prometheus through an HTTPS proxy requires an active Admin and upgrades the legacy cookie path', async (t) => {
  const previous = process.env.AUTH_COOKIE_SECURE;
  process.env.AUTH_COOKIE_SECURE = '1';
  t.after(() => { if (previous === undefined) delete process.env.AUTH_COOKIE_SECURE; else process.env.AUTH_COOKIE_SECURE = previous; });
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  const auth = await listen(t, express().use(createAuthRouter({
    async findSession(id, role) {
      if (id === hash && role === 'ADMIN') return {
        user_id: 'admin', role, account_status: 'ACTIVE', expires_at: new Date(Date.now() + 600_000)
      };
    },
    async revokeSession() {}
  })));
  const prometheus = await listen(t, express().get('/prometheus/', (req, res) => {
    assert.equal(req.headers.cookie, undefined);
    res.send('Prometheus');
  }));
  const gateway = await listen(t, createGatewayApp({ services: { auth, prometheus }, cookieSecure: true, serveFrontend: false }));
  const forwarded = { 'X-Forwarded-Proto': 'https' };
  assert.equal((await fetch(gateway + '/prometheus/', { headers: forwarded })).status, 401);
  assert.equal((await fetch(gateway + '/prometheus/', { headers: { ...forwarded, Cookie: `mgd_user_session=${token}` } })).status, 401);
  const Cookie = `mgd_admin_session=${token}`;
  const refresh = await fetch(gateway + '/api/v1/auth/session?portal=admin', { headers: { ...forwarded, Cookie } });
  const cookies = refresh.headers.getSetCookie();
  assert.equal(refresh.status, 200);
  assert.match(cookies[0], /Path=\/api\/v1;.*Max-Age=0/);
  assert.match(cookies[1], /Path=\/; HttpOnly; SameSite=Lax; Secure/);
  assert.equal((await fetch(gateway + '/prometheus/', { headers: { ...forwarded, Cookie } })).status, 200);
  const logout = await fetch(gateway + '/api/v1/auth/session?portal=admin', { method: 'DELETE', headers: { ...forwarded, Cookie } });
  assert.equal(logout.status, 200);
  assert.equal(logout.headers.getSetCookie().filter((value) => value.includes('Max-Age=0')).length, 2);
});

test('ngrok scrapes expose the tunnel and HTTPS reachability as separate metrics, including failure', async (t) => {
  let active = true;
  let reachable = false;
  const calls = [];
  const gateway = await listen(t, createGatewayApp({ serveFrontend: false, ngrokFetch: async (url, options) => {
    calls.push(url);
    if (url.endsWith('/api/tunnels')) return Response.json({ tunnels: active ? [
      { name: 'other', public_url: 'https://other.invalid' }, { name: 'angiday-app', public_url: 'https://test.invalid' }
    ] : [] });
    assert.equal(options.headers['ngrok-skip-browser-warning'], '1');
    return reachable ? Response.json({ success: true, service: 'angiday-api-gateway' }) : new Response('<html>Unreachable</html>', { status: 502 });
  } }));
  async function scrape() {
    const response = await fetch(gateway + '/metrics/ngrok');
    assert.equal(response.status, 200);
    return response.text();
  }
  let body = await scrape();
  assert.match(body, /angiday_ngrok_tunnel_active\{.*\} 1/);
  assert.match(body, /angiday_ngrok_public_probe_success\{.*\} 0/);
  assert.match(body, /angiday_ngrok_public_probe_status_code\{.*\} 502/);
  assert.equal(calls.at(-1), 'https://test.invalid/api/v1/gateway/livez');
  reachable = true;
  assert.match(await scrape(), /angiday_ngrok_public_probe_success\{.*\} 1/);
  active = false;
  body = await scrape();
  assert.match(body, /angiday_ngrok_tunnel_active\{.*\} 0/);
  assert.match(body, /angiday_ngrok_public_probe_success\{.*\} 0/);
  assert.equal((await fetch(gateway + '/metrics/ngrok', { headers: { 'X-Forwarded-Proto': 'https' } })).status, 404);
});

test('Meteosource meters weather cache hits, failed requests and quota rejections', async (t) => {
  const serviceName = 'weather-usage-test';
  const usage = createExternalApiUsage({ provider: 'meteosource', serviceName, dailyLimit: 1, logger: { warn() {} } });
  const db = { async execute(_query, [lat]) { return [lat === '21.000' ? [{ payload: { temp: 22 } }] : []]; } };
  let calls = 0;
  const router = createWeatherRouter(db, { usage, env: { METEOSOURCE_API_KEY: 'test-key' }, fetchImpl: async () => {
    calls++;
    return new Response(null, { status: 429 });
  } });
  const base = await listen(t, express().use(router));
  const weather = (latitude) => fetch(`${base}/api/v1/context/morning-greeting?q=${latitude},105`);
  assert.equal((await weather(22)).status, 503);
  assert.match((await (await weather(23)).json()).error, /giới hạn/);
  assert.equal((await weather(21)).status, 200);
  assert.equal(calls, 1);
  const metrics = await getServiceMetrics(serviceName).register.metrics();
  for (const outcome of ['cache_hit', 'upstream_error', 'quota_blocked']) {
    assert.match(metrics, new RegExp(`outcome="${outcome}".* 1\\n`));
  }
});
