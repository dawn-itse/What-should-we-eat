const http = require('node:http');
const https = require('node:https');

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade'
]);

// Các header định danh nội bộ tuyệt đối không được nhận từ trình duyệt bên ngoài
const SPOOFABLE_HEADERS = new Set([
  'x-user-id',
  'x-user-role',
  'x-account-status',
  'x-user-display-name',
  'x-internal-token',
  'x-report-reviewer-id',
  'x-report-reviewer-role'
]);

function buildUpstreamHeaders(req, extraHeaders = {}) {
  const headers = {};
  for (const [rawKey, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    const key = rawKey.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(key) || SPOOFABLE_HEADERS.has(key)) continue;
    headers[rawKey] = value;
  }

  const clientIp = req.socket?.remoteAddress || '127.0.0.1';
  headers['x-forwarded-for'] = req.headers['x-forwarded-for']
    ? `${req.headers['x-forwarded-for']}, ${clientIp}`
    : clientIp;
  headers['x-forwarded-proto'] = req.protocol || 'http';
  if (req.headers.host) {
    headers['x-forwarded-host'] = req.headers.host;
    // Giữ nguyên Host gốc của Gateway để kiểm tra Same-Origin bên Auth Service hoạt động chính xác
    headers.host = req.headers.host;
  }

  for (const [k, v] of Object.entries(extraHeaders)) {
    if (v !== undefined && v !== null && v !== '') {
      headers[k] = String(v);
    }
  }
  return headers;
}

function forwardHttpRequest(req, res, { targetBaseUrl, serviceName, upstreamPath, extraHeaders = {}, timeoutMs = 12_000, forwardCookies = true }) {
  return new Promise((resolve) => {
    let target;
    try {
      const base = new URL(targetBaseUrl);
      const rawUrl = String(req.originalUrl || req.url || '/');
      const queryIndex = rawUrl.indexOf('?');
      const query = queryIndex < 0 ? '' : rawUrl.slice(queryIndex);
      const path = upstreamPath ? upstreamPath + query : rawUrl;
      const safeRelUrl = '/' + path.replace(/^\/+/, '');
      target = new URL(safeRelUrl, base.origin);
      if (target.origin !== base.origin) throw new Error('ORIGIN_MISMATCH');
    } catch {
      res.status(500).json({ success: false, error: `Cấu hình URL của ${serviceName} không hợp lệ.` });
      return resolve();
    }

    const transport = target.protocol === 'https:' ? https : http;
    const headers = buildUpstreamHeaders(req, extraHeaders);
    if (!forwardCookies) delete headers.cookie;

    const upstreamReq = transport.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        method: req.method,
        path: `${target.pathname}${target.search}`,
        headers,
        timeout: timeoutMs
      },
      (upstreamRes) => {
        if (!res.headersSent) {
          res.statusCode = upstreamRes.statusCode || 502;
          for (const [key, val] of Object.entries(upstreamRes.headers)) {
            if (val === undefined || HOP_BY_HOP_HEADERS.has(key.toLowerCase()) ||
                (key === 'cache-control' && res.hasHeader('Cache-Control'))) continue;
            res.setHeader(key, val);
          }
          res.setHeader('X-Gateway', 'angiday-api-gateway');
          res.setHeader('X-Routed-Service', serviceName);
        }
        upstreamRes.pipe(res);
        upstreamRes.on('end', resolve);
        upstreamRes.on('error', () => {
          if (!res.writableEnded) res.end();
          resolve();
        });
      }
    );

    upstreamReq.on('timeout', () => {
      upstreamReq.destroy(Object.assign(new Error('UPSTREAM_TIMEOUT'), { code: 'ETIMEDOUT' }));
    });

    upstreamReq.on('error', (error) => {
      if (!res.headersSent) {
        const isLegacyGeo = (req.originalUrl || req.url).startsWith('/api/geo/');
        const status = error.code === 'ETIMEDOUT' ? 504 : 503;
        const message = error.code === 'ETIMEDOUT'
          ? `Dịch vụ ${serviceName} phản hồi quá thời gian chờ.`
          : `Dịch vụ ${serviceName} hiện không khả dụng.`;
        res
          .set('Cache-Control', 'no-store')
          .set('X-Gateway', 'angiday-api-gateway')
          .set('X-Routed-Service', serviceName)
          .status(status)
          .json(isLegacyGeo ? { error: message, code: 'SERVICE_UNAVAILABLE' } : { success: false, error: message });
      }
      resolve();
    });

    req.pipe(upstreamReq);
  });
}

async function fetchJson(url, { headers = {}, timeoutMs = 4000 } = {}) {
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(timeoutMs)
    });
    const body = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, body };
  } catch (error) {
    return { ok: false, status: 503, body: null, error };
  }
}

module.exports = {
  SPOOFABLE_HEADERS,
  buildUpstreamHeaders,
  forwardHttpRequest,
  fetchJson
};
