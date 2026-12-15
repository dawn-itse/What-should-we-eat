require('../../config');
const path = require('node:path');
const express = require('express');
const { reply, fail, methodNotAllowed, apiErrors } = require('../../lib/http');
const { attachMetrics } = require('../../lib/metrics');
const { forwardHttpRequest, fetchJson } = require('./proxy');
const { mountNgrokProbe } = require('./ngrokProbe');

const TOKEN_RE = /^[\w-]{43}$/;

function cookieToken(req, cookieName) {
  const cookie = req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(cookieName + '='));
  const token = cookie?.slice(cookieName.length + 1);
  return TOKEN_RE.test(token ?? '') ? token : null;
}

function normalizePath(pathname) {
  if (!pathname || pathname === '/') return '/';
  return pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
}

function defaultServiceUrls(env = process.env) {
  return {
    weather: (env.WEATHER_SERVICE_URL || `http://127.0.0.1:${Number(env.WEATHER_PORT) || 4001}`).replace(/\/+$/, ''),
    nlp: (env.NLP_SERVICE_URL || `http://127.0.0.1:${Number(env.NLP_PORT) || 4002}`).replace(/\/+$/, ''),
    search: (
      env.CATALOG_SERVICE_URL ||
      env.RESTAURANT_SEARCH_SERVICE_URL ||
      `http://localhost:${Number(env.RESTAURANT_SEARCH_PORT) || 4003}`
    ).replace(/\/+$/, ''),
    geo: (env.GEO_SERVICE_URL || `http://localhost:${Number(env.GEO_SERVICE_PORT) || 4004}`).replace(/\/+$/, ''),
    feedback: (
      env.REVIEW_SERVICE_URL ||
      env.FEEDBACK_SERVICE_URL ||
      `http://127.0.0.1:${Number(env.FEEDBACK_PORT) || 4005}`
    ).replace(/\/+$/, ''),
    preference: (env.PREFERENCE_SERVICE_URL || `http://127.0.0.1:${Number(env.PREFERENCE_PORT) || 4006}`).replace(/\/+$/, ''),
    auth: (env.AUTH_SERVICE_URL || `http://127.0.0.1:${Number(env.AUTH_PORT) || 4007}`).replace(/\/+$/, ''),
    grafana: (env.GRAFANA_SERVICE_URL || '').replace(/\/+$/, ''),
    prometheus: (env.PROMETHEUS_SERVICE_URL || '').replace(/\/+$/, ''),
    ngrokInspect: (env.NGROK_INSPECT_URL || 'http://ngrok:4040').replace(/\/+$/, '')
  };
}

/**
 * Xác định service đích và chính sách Auth Guard cho từng request /api/*.
 * authPolicy:
 * - 'PUBLIC'         : Không bắt buộc đăng nhập
 * - 'USER'           : Bắt buộc phiên USER đang ACTIVE (chặn Guest & ADMIN)
 * - 'ADMIN'          : Bắt buộc phiên ADMIN đang ACTIVE
 * - 'OPTIONAL_ADMIN' : Nếu có phiên ADMIN hợp lệ thì gắn header Admin, ngược lại cho qua như khách
 */
function resolveRouteTarget(rawPath, method) {
  const cleanPath = normalizePath(rawPath);
  const upperMethod = String(method || 'GET').toUpperCase();

  // Cookie Admin có Path=/api/v1. Giữ API trình duyệt trong phạm vi cookie
  // rồi định tuyến sang đúng endpoint nội bộ sau khi kiểm tra phiên.
  const browserAdminPrefix = '/api/v1/admin/';
  if (cleanPath.startsWith(browserAdminPrefix)) {
    const upstreamPath = '/api/internal/v1/' + cleanPath.slice(browserAdminPrefix.length);
    const route = resolveRouteTarget(upstreamPath, upperMethod);
    return route?.injectInternalToken ? { ...route, upstreamPath } : null;
  }

  // 1. API nội bộ (/api/internal/v1/*): chặn truy cập công khai; chỉ mở cho ADMIN đã xác thực
  if (cleanPath.startsWith('/api/internal/v1/geo')) {
    return { key: 'geo', serviceName: 'routing-geo-service', authPolicy: 'ADMIN', injectInternalToken: 'geo' };
  }
  if (
    cleanPath === '/api/internal/v1/restaurants' ||
    cleanPath.startsWith('/api/internal/v1/restaurants/') ||
    cleanPath.startsWith('/api/internal/v1/menu-items/') ||
    cleanPath === '/api/internal/v1/owner-applications' ||
    cleanPath.startsWith('/api/internal/v1/owner-applications/')
  ) {
    return { key: 'search', serviceName: 'restaurant-search-service', authPolicy: 'ADMIN', injectInternalToken: 'catalog' };
  }
  if (cleanPath.startsWith('/api/internal/')) {
    return null;
  }

  // 2. Auth Service (4007)
  if (cleanPath.startsWith('/api/v1/auth/')) {
    return { key: 'auth', serviceName: 'auth-service', authPolicy: 'PUBLIC' };
  }

  // 3. Context & Weather Service (4001)
  if (cleanPath.startsWith('/api/v1/context/')) {
    return { key: 'weather', serviceName: 'context-weather-service', authPolicy: 'PUBLIC' };
  }

  // 4. NLP Conversation Service (4002)
  if (cleanPath.startsWith('/api/v1/nlp/')) {
    return { key: 'nlp', serviceName: 'nlp-conversation-service', authPolicy: 'PUBLIC' };
  }

  // 5. User Preference Service (4006)
  if (cleanPath.startsWith('/api/v1/preferences/')) {
    return { key: 'preference', serviceName: 'user-preference-service', authPolicy: 'PUBLIC' };
  }
  if (cleanPath === '/api/v1/user' || cleanPath.startsWith('/api/v1/user/')) {
    return { key: 'preference', serviceName: 'user-preference-service', authPolicy: 'USER' };
  }

  // 6. Feedback & Review Service (4005) — kiểm tra /restaurants/:id/reviews trước /restaurants/*
  if (cleanPath.startsWith('/api/v1/feedback/')) {
    return { key: 'feedback', serviceName: 'feedback-review-service', authPolicy: 'PUBLIC' };
  }
  if (/^\/api\/v1\/restaurants\/[^/]+\/reviews$/.test(cleanPath)) {
    return {
      key: 'feedback',
      serviceName: 'feedback-review-service',
      authPolicy: upperMethod === 'POST' ? 'USER' : 'PUBLIC'
    };
  }
  if (cleanPath === '/api/v1/reviews/stats' || cleanPath === '/api/v1/reviews/summaries') {
    return { key: 'feedback', serviceName: 'feedback-review-service', authPolicy: 'PUBLIC' };
  }
  if (cleanPath === '/api/v1/reviews') {
    const authPolicy = upperMethod === 'POST' ? 'USER' : upperMethod === 'GET' ? 'OPTIONAL_ADMIN' : 'PUBLIC';
    return { key: 'feedback', serviceName: 'feedback-review-service', authPolicy };
  }
  if (/^\/api\/v1\/reviews\/[^/]+\/status$/.test(cleanPath)) {
    return { key: 'feedback', serviceName: 'feedback-review-service', authPolicy: 'ADMIN' };
  }
  if (cleanPath === '/api/v1/price-reports') {
    const authPolicy = upperMethod === 'GET' ? 'ADMIN' : upperMethod === 'POST' ? 'USER' : 'PUBLIC';
    return { key: 'feedback', serviceName: 'feedback-review-service', authPolicy };
  }
  if (/^\/api\/v1\/price-reports\/[^/]+\/(?:moderation|verify|reject)$/.test(cleanPath)) {
    return { key: 'feedback', serviceName: 'feedback-review-service', authPolicy: 'USER_OR_ADMIN' };
  }
  if (cleanPath === '/api/v1/contributions') {
    const authPolicy = upperMethod === 'GET' ? 'ADMIN' : upperMethod === 'POST' ? 'USER' : 'PUBLIC';
    return { key: 'feedback', serviceName: 'feedback-review-service', authPolicy };
  }
  if (/^\/api\/v1\/contributions\/[^/]+\/(?:moderation|approve|reject)$/.test(cleanPath)) {
    return { key: 'feedback', serviceName: 'feedback-review-service', authPolicy: 'USER_OR_ADMIN' };
  }
  if (cleanPath === '/api/v1/audit-events') {
    return {
      key: 'feedback',
      serviceName: 'feedback-review-service',
      authPolicy: upperMethod === 'GET' ? 'ADMIN' : 'PUBLIC'
    };
  }

  // 7. Routing & Geo Service (4004)
  if (cleanPath.startsWith('/api/geo/') || cleanPath.startsWith('/api/v1/geo/')) {
    return { key: 'geo', serviceName: 'routing-geo-service', authPolicy: 'PUBLIC' };
  }

  // 8. Restaurant Search Service (4003)
  if (cleanPath === '/api/v1/owner/reports') {
    return { key: 'feedback', serviceName: 'feedback-review-service', authPolicy: 'USER' };
  }
  if (cleanPath === '/api/v1/visit-intents' || cleanPath.startsWith('/api/v1/visit-intents/')) {
    const publicCount = ['GET', 'HEAD'].includes(upperMethod) &&
      (cleanPath === '/api/v1/visit-intents/counts' || /^\/api\/v1\/visit-intents\/count\/[^/]+$/.test(cleanPath));
    return { key: 'search', serviceName: 'restaurant-search-service', authPolicy: publicCount ? 'PUBLIC' : 'USER' };
  }
  if (cleanPath.startsWith('/api/v1/owner/')) {
    return { key: 'search', serviceName: 'restaurant-search-service', authPolicy: 'USER' };
  }
  if (cleanPath === '/api/v1/restaurants' || cleanPath.startsWith('/api/v1/restaurants/')) {
    return { key: 'search', serviceName: 'restaurant-search-service', authPolicy: 'PUBLIC' };
  }

  return null;
}

function buildIdentityHeaders(user) {
  if (!user) return {};
  return {
    'X-User-Id': user.user_id,
    'X-User-Role': user.role,
    'X-Account-Status': user.account_status,
    'X-User-Display-Name': encodeURIComponent(user.display_name || 'Người dùng')
  };
}

function createGatewayApp({
  services = defaultServiceUrls(),
  internalToken = process.env.INTERNAL_API_TOKEN || '',
  geoInternalToken = process.env.GEO_INTERNAL_API_TOKEN || process.env.INTERNAL_API_TOKEN || '',
  cookieSecure = process.env.AUTH_COOKIE_SECURE === '1',
  ngrokFetch = fetch,
  serveFrontend = true
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  attachMetrics(app, 'api-gateway', { allowForwarded: false });

  mountNgrokProbe(app, services.ngrokInspect || 'http://ngrok:4040', ngrokFetch);

  async function verifySessionWithAuthService(req, portal) {
    const cookieName = portal === 'admin' ? 'mgd_admin_session' : 'mgd_user_session';
    const rawToken = cookieToken(req, cookieName);
    if (!rawToken) return { state: 'NO_COOKIE', user: null };

    const suffix = portal === 'admin' ? '?portal=admin' : '';
    const res = await fetchJson(`${services.auth}/api/v1/auth/session${suffix}`, {
      headers: { Cookie: `${cookieName}=${rawToken}` },
      timeoutMs: 4000
    });

    if (res.status === 503) return { state: 'AUTH_UNAVAILABLE', user: null };
    if (!res.ok || !res.body?.data?.user) return { state: 'INVALID', user: null };
    return { state: 'VALID', user: res.body.data.user };
  }

  // Chống giả mạo nguồn (CSRF Same-Origin) cho các thao tác ghi dữ liệu qua trình duyệt
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('Origin');
    if (origin && origin !== `http${cookieSecure ? 's' : ''}://${req.get('Host')}`) {
      return fail(res, 403, 'Nguồn yêu cầu không hợp lệ.');
    }
    return next();
  });

  // ===========================================================================
  // 1. BFF / Aggregator Endpoints của riêng API Gateway (Port 4000)
  // ===========================================================================
  app.get('/api/v1/gateway/health', async (_req, res) => {
    const probes = [
      { key: 'weather', service: 'context-weather-service', path: '/readyz' },
      { key: 'nlp', service: 'nlp-conversation-service', path: '/readyz' },
      { key: 'search', service: 'restaurant-search-service', path: '/api/v1/restaurants/health' },
      { key: 'geo', service: 'routing-geo-service', path: '/api/v1/geo/health' },
      { key: 'feedback', service: 'feedback-review-service', path: '/readyz' },
      { key: 'preference', service: 'user-preference-service', path: '/readyz' },
      { key: 'auth', service: 'auth-service', path: '/readyz' }
    ];

    const checks = await Promise.all(
      probes.map(async (p) => {
        try {
          const response = await fetch(services[p.key] + p.path, { signal: AbortSignal.timeout(5000) });
          await response.body?.cancel();
          const healthy = response.status === 200;
          return { service: p.service, target: services[p.key], status: healthy ? 'UP' : 'DEGRADED', http_status: response.status };
        } catch {
          return { service: p.service, target: services[p.key], status: 'DOWN', http_status: null };
        }
      })
    );

    const allUp = checks.every((c) => c.status === 'UP');
    return reply(res.set('X-Gateway', 'angiday-api-gateway'), 200, {
      success: true,
      data: {
        gateway: 'angiday-api-gateway',
        status: allUp ? 'UP' : 'PARTIAL',
        services: checks
      }
    });
  });
  app.all('/api/v1/gateway/health', methodNotAllowed('GET'));

  // BFF Aggregator: gom khu vực tìm kiếm + danh mục cá nhân hóa + phiên người dùng trong 1 lượt gọi
  app.get('/api/v1/gateway/bootstrap', async (req, res) => {
    const [areasRes, catalogRes, sessionCheck] = await Promise.all([
      fetchJson(`${services.geo}/api/v1/geo/areas`),
      fetchJson(`${services.preference}/api/v1/preferences/catalog`),
      verifySessionWithAuthService(req, 'user')
    ]);

    return reply(res.set('X-Gateway', 'angiday-api-gateway'), 200, {
      success: true,
      data: {
        areas: areasRes.ok ? areasRes.body?.data ?? [] : [],
        preference_catalog: catalogRes.ok ? catalogRes.body?.data ?? null : null,
        user: sessionCheck.state === 'VALID' ? sessionCheck.user : null
      }
    });
  });
  app.all('/api/v1/gateway/bootstrap', methodNotAllowed('GET'));

  // ===========================================================================
  // 2. Auth Guard & Định tuyến Reverse Proxy tới 7 SOA Services (4001–4007)
  // ===========================================================================
  app.use('/api', async (req, res) => {
    const route = resolveRouteTarget(req.originalUrl.split('?')[0], req.method);
    if (!route) {
      return fail(res.set('X-Gateway', 'angiday-api-gateway'), 404, 'Không tìm thấy API.');
    }

    const extraHeaders = {};

    if (route.authPolicy === 'USER') {
      const userCheck = await verifySessionWithAuthService(req, 'user');
      if (userCheck.state === 'AUTH_UNAVAILABLE') {
        return fail(res, 503, 'Auth Service hiện không khả dụng để xác thực phiên.');
      }
      if (userCheck.state !== 'VALID') {
        const adminCheck = await verifySessionWithAuthService(req, 'admin');
        if (adminCheck.state === 'VALID') {
          return fail(res, 403, 'Tài khoản Quản trị viên (ADMIN) không dùng cho thao tác của người dùng.');
        }
        return fail(res, 401, 'Bạn cần đăng nhập để thực hiện thao tác này. Khách (Guest) không có bản ghi APP_USER.');
      }
      if (userCheck.user.role !== 'USER') {
        return fail(res, 403, 'Chỉ tài khoản Người dùng (USER) mới được phép thực hiện thao tác này.');
      }
      if (userCheck.user.account_status !== 'ACTIVE') {
        return fail(res, 403, `Tài khoản đang ở trạng thái ${userCheck.user.account_status}.`);
      }
      Object.assign(extraHeaders, buildIdentityHeaders(userCheck.user));
    } else if (route.authPolicy === 'ADMIN') {
      const adminCheck = await verifySessionWithAuthService(req, 'admin');
      if (adminCheck.state === 'AUTH_UNAVAILABLE') {
        return fail(res, 503, 'Auth Service hiện không khả dụng để xác thực quyền Quản trị viên.');
      }
      if (adminCheck.state !== 'VALID') {
        const userCheck = await verifySessionWithAuthService(req, 'user');
        if (userCheck.state === 'VALID') {
          return fail(res, 403, 'Chỉ tài khoản Quản trị viên (ADMIN) mới có quyền truy cập.');
        }
        return fail(res, 401, 'Bạn cần đăng nhập tài khoản Quản trị viên (ADMIN).');
      }
      if (adminCheck.user.role !== 'ADMIN') {
        return fail(res, 403, 'Chỉ tài khoản Quản trị viên (ADMIN) mới có quyền truy cập.');
      }
      if (adminCheck.user.account_status !== 'ACTIVE') {
        return fail(res, 403, `Tài khoản Admin đang ở trạng thái ${adminCheck.user.account_status}.`);
      }
      Object.assign(extraHeaders, buildIdentityHeaders(adminCheck.user));
      if (route.injectInternalToken === 'geo' && geoInternalToken) {
        extraHeaders['X-Internal-Token'] = geoInternalToken;
      } else if (route.injectInternalToken === 'catalog' && internalToken) {
        extraHeaders['X-Internal-Token'] = internalToken;
      }
    } else if (route.authPolicy === 'USER_OR_ADMIN') {
      const sessions = await Promise.all(['user', 'admin'].map((portal) => verifySessionWithAuthService(req, portal)));
      if (!sessions.some((check) => check.state === 'VALID' && ['USER', 'ADMIN'].includes(check.user.role) &&
          check.user.account_status === 'ACTIVE')) {
        if (sessions.some((check) => check.state === 'AUTH_UNAVAILABLE')) {
          return fail(res, 503, 'Auth Service hiện không khả dụng để xác thực phiên.');
        }
        return fail(res, 401, 'Bạn cần đăng nhập để duyệt phản hồi.');
      }
    } else if (route.authPolicy === 'OPTIONAL_ADMIN') {
      const adminCheck = await verifySessionWithAuthService(req, 'admin');
      if (adminCheck.state === 'VALID' && adminCheck.user.role === 'ADMIN' && adminCheck.user.account_status === 'ACTIVE') {
        Object.assign(extraHeaders, buildIdentityHeaders(adminCheck.user));
      }
    }

    return forwardHttpRequest(req, res, {
      targetBaseUrl: services[route.key],
      serviceName: route.serviceName,
      upstreamPath: route.upstreamPath,
      extraHeaders
    });
  });

  // ===========================================================================
  // 2.5. Reverse Proxy cho Grafana (/grafana) & Prometheus (/prometheus) qua Gateway / ngrok
  // ===========================================================================
  // Chỉ chuyển hướng đường dẫn thiếu dấu / cuối để tránh tự chuyển hướng.
  if (services.grafana) {
    app.get(/^\/grafana$/i, (_req, res) => res.redirect(302, '/grafana/'));
    app.use('/grafana', (req, res) => forwardHttpRequest(req, res, {
      targetBaseUrl: services.grafana,
      serviceName: 'grafana',
      timeoutMs: 30_000
    }));
  }

  if (services.prometheus) {
    app.get(/^\/prometheus$/i, (_req, res) => res.redirect(302, '/prometheus/'));
    app.use('/prometheus', async (req, res) => {
      // Khi truy cập từ Internet (qua ngrok có X-Forwarded-For), yêu cầu phiên Admin để bảo vệ Prometheus
      const forwarded = req.get('X-Forwarded-For') || req.get('X-Forwarded-Host') || req.get('X-Forwarded-Proto');
      if (forwarded || (cookieSecure && !['localhost', '127.0.0.1', '[::1]'].includes(req.hostname))) {
        const adminCheck = await verifySessionWithAuthService(req, 'admin');
        res.set('Cache-Control', 'no-store');
        if (adminCheck.state === 'AUTH_UNAVAILABLE') return res.status(503).type('text').send('Dịch vụ đăng nhập tạm thời không phản hồi.');
        if (adminCheck.state !== 'VALID' || adminCheck.user?.role !== 'ADMIN' || adminCheck.user?.account_status !== 'ACTIVE') {
          return res.status(401).type('text/html; charset=utf-8').send(
            '<h3>Cần đăng nhập Quản trị viên tại <a href="/admin.html">/admin.html</a> trước khi xem Prometheus qua Internet.</h3>'
          );
        }
      }
      return forwardHttpRequest(req, res, {
        targetBaseUrl: services.prometheus,
        serviceName: 'prometheus',
        forwardCookies: false,
        timeoutMs: 30_000
      });
    });
  }

  // ===========================================================================
  // 3. Phục vụ giao diện Frontend cùng Origin với API Gateway
  // ===========================================================================
  if (serveFrontend) {
    const repoRoot = path.join(__dirname, '..', '..', '..');
    app.get('/shared/dishText.mjs', (_req, res) => res.sendFile(path.join(repoRoot, 'shared', 'dishText.mjs')));
    app.use(express.static(path.join(repoRoot, 'frontend'), { dotfiles: 'ignore' }));
    app.use((_req, res) => res.status(404).type('text').send('404 Not Found'));
  }

  app.use(apiErrors);
  return app;
}

if (require.main === module) {
  const port = Number(process.env.GATEWAY_PORT) || 4000;
  const app = createGatewayApp();
  const host = process.env.LISTEN_HOST || 'localhost';
  app.listen(port, host, (error) => {
    if (error) {
      console.error('API Gateway:', error.code || error.name);
      process.exitCode = 1;
      return;
    }
    console.log(`API Gateway đang chạy tại http://localhost:${port}`);
  });
}

module.exports = {
  createGatewayApp,
  defaultServiceUrls,
  resolveRouteTarget
};
