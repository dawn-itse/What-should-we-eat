import { requestData } from './http.js';

export function requestAuth(action, { portal = 'user', body } = {}) {
  const route = action === 'register' ? 'register' : 'session';
  const method = action === 'current' ? 'GET' : action === 'logout' ? 'DELETE' : 'POST';
  const query = portal === 'admin' ? '?portal=admin' : '';
  return requestData('auth-service', '/api/v1/auth/' + route + query, {
    method, body, timeoutMs: 10000, allowed: action === 'current' ? [401] : [], expectData: action !== 'logout'
  });
}
