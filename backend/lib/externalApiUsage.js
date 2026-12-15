const { Counter, Gauge, Histogram } = require('prom-client');
const { getServiceMetrics } = require('./metrics');

const OUTCOMES = ['upstream_ok', 'upstream_error', 'cache_hit', 'quota_blocked'];
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const dailyReaders = new WeakMap();
const usageDay = (timestamp) => new Date(timestamp + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
const roundCoordinates = (text) => text.replace(/-?\d+\.\d{5,}/g, (value) => Number(value).toFixed(4));

function envNumber(value, fallback = 0) {
  if (value === undefined || String(value).trim() === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error('Cấu hình API ngoài phải là số không âm.');
  return number;
}

function createMysqlUsageStore(db) {
  return {
    async reserve(day, limit) {
      await db.execute('INSERT IGNORE INTO external_api_usage (usage_day, calls) VALUES (?, 0)', [day]);
      const [result] = await db.execute(
        'UPDATE external_api_usage SET calls = calls + 1 WHERE usage_day = ? AND (? = 0 OR calls < ?)',
        [day, limit, limit]
      );
      return result.affectedRows === 1;
    },
    async read(day) {
      const [rows] = await db.execute('SELECT calls FROM external_api_usage WHERE usage_day = ?', [day]);
      return Number(rows[0]?.calls ?? 0);
    }
  };
}

function createMemoryUsageStore() {
  let day;
  let calls = 0;
  return {
    reserve(today, limit) {
      if (day !== today) {
        day = today;
        calls = 0;
      }
      if (limit && calls >= limit) return false;
      calls++;
      return true;
    },
    read(today) { return day === today ? calls : 0; }
  };
}

function createExternalApiUsage({ provider, serviceName, dailyLimit = 0, costPerCall = 0, cacheEnabled = true,
  maxCacheEntries = 2000, now = Date.now, logger = console, store = createMemoryUsageStore(), endpoints = [] }) {
  if (!Number.isSafeInteger(dailyLimit) || dailyLimit < 0) throw new Error('Hạn mức API ngày phải là số nguyên không âm.');
  const { register } = getServiceMetrics(serviceName);
  const metric = (Type, name, help, labelNames, collect) => register.getSingleMetric(name) ||
    new Type({ name, help, labelNames, registers: [register], collect });
  const requests = metric(Counter, 'external_api_requests_total', 'External API requests by outcome', ['provider', 'endpoint', 'outcome']);
  const duration = metric(Histogram, 'external_api_upstream_duration_seconds', 'Upstream external API request duration', ['provider', 'endpoint']);
  const cost = metric(Counter, 'external_api_estimated_cost_total', 'Estimated cost of attempted upstream requests in configured currency', ['provider']);
  const limit = metric(Gauge, 'external_api_daily_limit', 'Daily upstream request limit, or zero when unlimited', ['provider']);
  const unitCost = metric(Gauge, 'external_api_cost_per_call', 'Configured estimated cost of one upstream request', ['provider']);
  if (!dailyReaders.has(register)) dailyReaders.set(register, new Map());
  const readers = dailyReaders.get(register);
  const readToday = () => store.read(usageDay(now()));
  readers.set(provider, readToday);
  const today = metric(Gauge, 'external_api_calls_today', 'Upstream requests reserved since midnight in Vietnam', ['provider'], async function () {
    await Promise.all([...readers].map(async ([name, read]) => {
      try { this.set({ provider: name }, await read()); }
      catch { this.set({ provider: name }, NaN); }
    }));
  });
  const cache = new Map();
  const initialized = new Set();
  let warnedDay;

  const record = (endpoint, outcome, value = 1) => requests.inc({ provider, endpoint, outcome }, value);
  function initialize(endpoint) {
    if (initialized.has(endpoint)) return;
    initialized.add(endpoint);
    for (const outcome of OUTCOMES) record(endpoint, outcome, 0);
    duration.zero({ provider, endpoint });
  }
  endpoints.forEach(initialize);
  today.set({ provider }, 0);
  limit.set({ provider }, dailyLimit);
  unitCost.set({ provider }, costPerCall);
  cost.inc({ provider }, 0);

  return {
    cacheEnabled,
    cacheHit(endpoint) { initialize(endpoint); record(endpoint, 'cache_hit'); },
    async snapshot() { return { callsToday: await readToday(), dailyLimit }; },
    async track(endpoint, { cacheKey, ttlMs, onQuotaExceeded, onStoreUnavailable }, loader) {
      initialize(endpoint);
      const stamp = now();
      const key = cacheEnabled && ttlMs > 0 && cacheKey !== undefined ? `${endpoint}:${cacheKey}` : null;
      if (key !== null && cache.has(key)) {
        const hit = cache.get(key);
        cache.delete(key);
        if (hit.expiresAt > stamp) {
          cache.set(key, hit);
          record(endpoint, 'cache_hit');
          return hit.value;
        }
      }

      const day = usageDay(stamp);
      let reserved;
      try { reserved = await store.reserve(day, dailyLimit); }
      catch {
        logger.warn?.(`[external-api] ${provider}: không ghi được hạn mức.`);
        throw onStoreUnavailable();
      }
      if (!reserved) {
        record(endpoint, 'quota_blocked');
        if (warnedDay !== day) logger.warn?.(`[external-api] ${provider}: đã hết hạn mức ngày.`);
        warnedDay = day;
        throw onQuotaExceeded();
      }
      cost.inc({ provider }, costPerCall);
      const stop = duration.startTimer({ provider, endpoint });
      try {
        const value = await loader();
        record(endpoint, 'upstream_ok');
        if (key !== null) {
          cache.set(key, { value, expiresAt: now() + ttlMs });
          if (cache.size > maxCacheEntries) cache.delete(cache.keys().next().value);
        }
        return value;
      } catch (error) {
        record(endpoint, 'upstream_error');
        throw error;
      } finally {
        stop();
      }
    }
  };
}

module.exports = { createExternalApiUsage, createMysqlUsageStore, envNumber, roundCoordinates };
