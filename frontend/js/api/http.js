const logs = [];
let subscriber;

export function onServiceLog(callback) {
  subscriber = callback;
}

export function emitServiceTrace(serviceName, endpoint, payloadSummary) {
  logs.unshift({ serviceName, endpoint, payloadSummary, timeStr: new Date().toTimeString().slice(0, 8) });
  if (logs.length > 12) logs.pop();
  subscriber?.(logs);
}

export async function requestData(service, path, {
  method = 'GET', body, signal, timeoutMs = 8000, allowed = [], expectData = true
} = {}) {
  const endpoint = `${method} ${path.split('?')[0]}`;
  const failure = (message, status, code) => {
    const error = `${service} · ${endpoint}${status ? ` (HTTP ${status})` : ''}${code ? ` [${code}]` : ''} · ${message}`;
    emitServiceTrace(service, endpoint, error);
    return { ok: false, status, code, error };
  };
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const requestBody = body instanceof FormData ? { body } :
      (body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      ...requestBody,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    if (allowed.includes(response.status)) return { ok: true, data: null };
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.success === false || !payload || (expectData && !Object.hasOwn(payload, 'data'))) {
      return failure(payload?.error || 'Phản hồi từ API không hợp lệ.', response.status, payload?.code);
    }
    return { ok: true, data: payload.data, source: payload.source };
  } catch (error) {
    if (signal?.aborted) return { ok: false, aborted: true };
    return failure(error.name === 'TimeoutError' ? 'API phản hồi quá thời gian chờ.' : 'Không kết nối được API.');
  }
}
