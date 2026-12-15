const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createExternalApiUsage } = require('../../../lib/externalApiUsage');
const { getServiceMetrics } = require('../../../lib/metrics');
const { createGoongClient } = require('../src/goongClient');

function setup(name, { dailyLimit = 0, payload = { results: [{ formatted_address: 'Hà Nội' }] } } = {}) {
  const serviceName = `goong-test-${name}`;
  let timestamp = Date.parse('2026-06-01T16:59:00Z');
  const usage = createExternalApiUsage({ provider: 'goong', serviceName, dailyLimit, costPerCall: 2,
    now: () => timestamp, logger: { warn() {} } });
  const urls = [];
  const client = createGoongClient({ apiKey: 'example-secret-key', usage, fetchImpl: async (url) => {
    urls.push(new URL(url));
    return Response.json(payload);
  } });
  return {
    client, usage, urls, advance: (ms) => { timestamp += ms; },
    metrics: () => getServiceMetrics(serviceName).register.metrics()
  };
}

test('Goong counts one upstream call for concurrent requests and caches rounded coordinates without changing the real request', async () => {
  const { client, urls, metrics, advance } = setup('rounded');
  const input = '21.100011,105.110011';
  const [first, second] = await Promise.all([client.reverse(input), client.reverse(input)]);
  assert.deepEqual(first, second);
  assert.deepEqual(await client.reverse('21.100014,105.110013'), first);
  assert.equal(urls.length, 1);
  assert.equal(urls[0].searchParams.get('latlng'), input);
  assert.match(await metrics(), /outcome="cache_hit".* 1\n/);
  assert.doesNotMatch(await metrics(), /example-secret-key|21\.1000/);
  advance(7 * 24 * 60 * 60_000);
  await client.reverse(input);
  assert.equal(urls.length, 2);
});

test('Goong counts malformed and rate-limited payloads as upstream errors and retries them', async () => {
  for (const [caseName, payload, code] of [
    ['rate', { status: 'OVER_QUERY_LIMIT' }, 'GOONG_RATE_LIMITED'],
    ['invalid', { status: 'OK', results: [{ wrong_field: true }] }, 'GOONG_BAD_RESPONSE']
  ]) {
    const { client, urls, metrics } = setup(caseName, { payload });
    for (let i = 0; i < 2; i++) await assert.rejects(client.reverse('21,105'), { code });
    assert.equal(urls.length, 2);
    assert.match(await metrics(), /outcome="upstream_error".* 2\n/);
  }
});

test('Goong caches empty results, blocks before fetch at the limit and starts a new day at Vietnam midnight', async () => {
  const { client, urls, advance, metrics, usage } = setup('quota', { dailyLimit: 2, payload: { status: 'ZERO_RESULTS' } });
  assert.equal(await client.reverse('21,105'), null);
  assert.equal(await client.reverse('21,106'), null);
  await assert.rejects(client.reverse('21,107'), { status: 503, code: 'GOONG_QUOTA_EXCEEDED' });
  assert.equal(await client.reverse('21,105'), null);
  assert.equal(urls.length, 2);
  assert.match(await metrics(), /outcome="quota_blocked".* 1\n/);
  assert.match(await metrics(), /external_api_estimated_cost_total\{.*\} 4\n/);
  advance(60_000);
  assert.match(await metrics(), /external_api_calls_today\{.*\} 0\n/);
  await client.reverse('21,107');
  assert.deepEqual(await usage.snapshot(), { callsToday: 1, dailyLimit: 2 });
  assert.equal(urls.length, 3);
});
