const USER_LOOKUP_ROUTE = '/api/internal/v1/auth/users/lookup';
const USER_LOOKUP_LIMIT = 80;
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function openAuthClient(baseUrl) {
  function base() {
    return (baseUrl || process.env.AUTH_SERVICE_URL ||
      `http://127.0.0.1:${process.env.AUTH_PORT || 4007}`).replace(/\/+$/, '');
  }

  async function request(path, options) {
    try {
      const res = await fetch(base() + path, {
        ...options,
        redirect: 'error',
        signal: AbortSignal.timeout(4000)
      });
      if (res.ok) return (await res.json()).data;
      await res.body?.cancel();
    } catch {
      // Auth can be temporarily unreachable while another service is still serving public data.
    }
    return null;
  }

  return {
    async session(cookie, role) {
      const name = role === 'ADMIN' ? 'mgd_admin_session' : 'mgd_user_session';
      const part = cookie?.split(';').map((value) => value.trim()).find((value) => value.startsWith(name + '='));
      if (!/^[\w-]{43}$/.test(part?.slice(name.length + 1) ?? '')) return null;
      const portal = role === 'ADMIN' ? '?portal=admin' : '';
      const data = await request('/api/v1/auth/session' + portal, { headers: { Cookie: part } });
      return data?.user ?? null;
    },

    async users(userIds) {
      const token = process.env.AUTH_INTERNAL_API_TOKEN || process.env.INTERNAL_API_TOKEN;
      if (!token) return new Map();
      const ids = [...new Set(userIds.filter((id) => typeof id === 'string' && USER_ID_PATTERN.test(id)))];
      const batches = [];
      for (let i = 0; i < ids.length; i += USER_LOOKUP_LIMIT) {
        batches.push(request(USER_LOOKUP_ROUTE, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Internal-Token': token },
          body: JSON.stringify({ user_ids: ids.slice(i, i + USER_LOOKUP_LIMIT) })
        }));
      }
      const results = await Promise.all(batches);
      return new Map(results.flatMap((data) => (data?.users ?? []).map((user) => [user.user_id, user])));
    }
  };
}

module.exports = { openAuthClient, USER_LOOKUP_ROUTE, USER_LOOKUP_LIMIT, USER_ID_PATTERN };
