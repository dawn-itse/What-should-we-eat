const { ServiceError } = require('../errors');

async function requireActor(authClient, cookie, role) {
  const user = await authClient?.session(cookie, role);
  if (!user) throw new ServiceError(401, 'UNAUTHORIZED', 'Bạn cần đăng nhập để thực hiện thao tác này.');
  if (user.role !== role || user.account_status !== 'ACTIVE') {
    throw new ServiceError(403, 'FORBIDDEN', 'Tài khoản không có quyền thực hiện thao tác này.');
  }
  return user;
}

module.exports = { requireActor };
