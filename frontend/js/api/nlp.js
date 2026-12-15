import { requestData } from './http.js';

export function resolveDish(text, source, signal) {
  return requestData('nlp-conversation-service', '/api/v1/nlp/parse', {
    method: 'POST', body: { text, source }, signal, timeoutMs: 3000
  });
}
