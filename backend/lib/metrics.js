const client = require('prom-client');

const SERVICE_NAME_MAP = {
  'API Gateway': 'api-gateway',
  'Context & Weather Service': 'context-weather-service',
  'NLP Conversation Service': 'nlp-conversation-service',
  'Restaurant Search Service': 'restaurant-search-service',
  'Routing & Geo Service': 'routing-geo-service',
  'Feedback & Review Service': 'feedback-review-service',
  'User Preference Service': 'user-preference-service',
  'Auth Service': 'auth-service'
};

const UUID_SEG_RE = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi;
const NUMERIC_SEG_RE = /\/\d+(?=\/|$)/g;
const AREA_OR_ID_SEG_RE = /(\/(?:restaurants|menu-items|reviews|price-reports|contributions|areas|favorites|locations)\/)[^/]+/g;

function normalizeServiceSlug(name) {
  if (SERVICE_NAME_MAP[name]) return SERVICE_NAME_MAP[name];
  return String(name || 'unknown-service')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'unknown-service';
}

function normalizeMetricRoute(req) {
  if (req.route?.path) {
    const base = req.baseUrl || '';
    const routePath = typeof req.route.path === 'string' ? req.route.path : req.route.path.toString();
    return (base + routePath) || '/';
  }
  const rawPath = String(req.originalUrl || req.url || '/').split('?')[0];
  return rawPath
    .replace(UUID_SEG_RE, '/:id')
    .replace(AREA_OR_ID_SEG_RE, '$1:id')
    .replace(NUMERIC_SEG_RE, '/:id')
    .replace(/\/{2,}/g, '/') || '/';
}

const registryByService = new Map();

function getServiceMetrics(serviceName) {
  const service = normalizeServiceSlug(serviceName);
  const existing = registryByService.get(service);
  if (existing) return existing;

  const register = new client.Registry();
  register.setDefaultLabels({ service });

  client.collectDefaultMetrics({
    register,
    eventLoopMonitoringPrecision: 10
  });

  const httpRequestsTotal = new client.Counter({
    name: 'http_requests_total',
    help: 'Total number of HTTP requests handled by the service',
    labelNames: ['method', 'route', 'status_code'],
    registers: [register]
  });

  const httpRequestErrorsTotal = new client.Counter({
    name: 'http_request_errors_total',
    help: 'Total number of HTTP requests resulting in 4xx or 5xx responses',
    labelNames: ['method', 'route', 'status_code'],
    registers: [register]
  });

  const httpRequestDurationSeconds = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'Duration of HTTP requests in seconds',
    labelNames: ['method', 'route', 'status_code'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [register]
  });

  const httpRequestsInFlight = new client.Gauge({
    name: 'http_requests_in_flight',
    help: 'Number of HTTP requests currently being processed',
    registers: [register]
  });

  const bundle = {
    service,
    register,
    httpRequestsTotal,
    httpRequestErrorsTotal,
    httpRequestDurationSeconds,
    httpRequestsInFlight
  };
  registryByService.set(service, bundle);
  return bundle;
}

/**
 * Gắn middleware đo HTTP metrics và endpoint GET /metrics cho ứng dụng Express.
 */
function attachMetrics(app, serviceName, { allowForwarded = true } = {}) {
  const metrics = getServiceMetrics(serviceName);

  app.get('/metrics', async (req, res) => {
    if (!allowForwarded && (req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'])) {
      return res.status(404).type('text/plain').send('404 Not Found');
    }
    try {
      const body = await metrics.register.metrics();
      res.set('Cache-Control', 'no-store');
      res.set('Content-Type', metrics.register.contentType);
      return res.status(200).send(body);
    } catch {
      return res.status(500).type('text/plain').send('Failed to collect metrics');
    }
  });

  app.use((req, res, next) => {
    const rawPath = String(req.originalUrl || req.url || '/').split('?')[0];
    if (rawPath === '/metrics' || rawPath === '/metrics/ngrok') return next();

    const startNs = process.hrtime.bigint();
    metrics.httpRequestsInFlight.inc();

    let recorded = false;
    const record = () => {
      if (recorded) return;
      recorded = true;
      metrics.httpRequestsInFlight.dec();

      const durationSeconds = Number(process.hrtime.bigint() - startNs) / 1e9;
      const labels = {
        method: String(req.method || 'GET').toUpperCase(),
        route: normalizeMetricRoute(req),
        status_code: String(res.statusCode || 500)
      };

      metrics.httpRequestsTotal.inc(labels);
      metrics.httpRequestDurationSeconds.observe(labels, durationSeconds);
      if (res.statusCode >= 400) {
        metrics.httpRequestErrorsTotal.inc(labels);
      }
    };

    res.on('finish', record);
    res.on('close', record);
    next();
  });

  return metrics;
}

module.exports = {
  attachMetrics,
  getServiceMetrics,
  normalizeServiceSlug,
  normalizeMetricRoute
};
