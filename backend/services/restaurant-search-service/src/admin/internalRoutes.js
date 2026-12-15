const express = require('express');
const { createHash, timingSafeEqual } = require('node:crypto');
const { ServiceError } = require('../errors');
const {
  send, asyncHandler, requireJson, jsonBody, methodNotAllowed, createErrorHandler
} = require('../http');
const { ID_PATTERN } = require('./adminValidation');
const { requireActor } = require('../owner/session');
const { sendDocument } = require('../owner/documents');

const INTERNAL_PREFIX = '/api/internal/v1/';
const MAX_BODY_BYTES = 16 * 1024;

const sha256 = (value) => createHash('sha256').update(value).digest();
const adminActor = ({ authClient, cookie }) => requireActor(authClient, cookie, 'ADMIN');

// Chỉ xử lý sau khi xác thực token nội bộ. Gateway loại bỏ hai header này từ trình duyệt.
function reportReviewer(req) {
  const userId = req.get('x-report-reviewer-id');
  const role = req.get('x-report-reviewer-role');
  if (!userId && !role) return null;
  if (!userId || !ID_PATTERN.test(userId) || !['USER', 'ADMIN'].includes(role)) {
    throw new ServiceError(400, 'INVALID_REVIEWER', 'Thông tin người duyệt không hợp lệ.');
  }
  return { user_id: userId, role, fromReport: true };
}

/** So sánh token theo thời gian không đổi (băm trước để hai chuỗi cùng độ dài). */
function tokenMatches(provided, expected) {
  if (typeof provided !== 'string' || !expected) return false;
  return timingSafeEqual(sha256(provided), sha256(expected));
}

// [method, đường dẫn (đoạn :tên là tham số), hàm xử lý, mã trả về khi tạo mới]
const ROUTES = [
  ['GET', '/restaurants', ({ admin, url }) => admin.listRestaurants(url.searchParams)],
  ['POST', '/restaurants', ({ admin, body }) => admin.createRestaurant(body), 201],
  ['GET', '/restaurants/:id', ({ admin, params }) => admin.getRestaurant(params.id)],
  ['GET', '/restaurant-owners', ({ admin, url }) => {
    const ids = url.searchParams.getAll('id');
    if (ids.length > 80 || ids.some((id) => !ID_PATTERN.test(id))) {
      throw new ServiceError(400, 'INVALID_REQUEST', 'Cần danh sách mã quán hợp lệ (tối đa 80 quán).');
    }
    return admin.listRestaurantOwners(ids);
  }],
  ['PATCH', '/restaurants/:id', ({ admin, params, body, ownerId }) => admin.updateRestaurant(params.id, body, ownerId)],
  ['PATCH', '/restaurants/:id/operational-info', async (request) =>
    request.admin.updateOperationalInfo(request.params.id, request.body, request.reviewer ?? await adminActor(request))],
  ['GET', '/owner-applications', async (request) => {
    await adminActor(request);
    return request.ownerApplications.list(request.url.searchParams);
  }],
  ['GET', '/owner-applications/:id/files/:kind', async (request) => {
    const { params, ownerApplications, uploadDir, res } = request;
    const name = await ownerApplications.file(params.id, params.kind, await adminActor(request));
    await sendDocument(res, uploadDir, name);
  }],
  ...['APPROVED', 'REJECTED'].map((decision) => [
    'POST', `/owner-applications/:id/${decision === 'APPROVED' ? 'approve' : 'reject'}`, async (request) => {
      const actor = await adminActor(request);
      return request.ownerApplications.review(request.params.id, decision, request.body, actor.user_id);
    }
  ]),
  ['POST', '/restaurants/:id/status', ({ admin, params, body }) => admin.setVisibility(params.id, body)],
  ['POST', '/restaurants/:id/verify', ({ admin, params, body, ownerId }) => admin.verifyRestaurant(params.id, body, ownerId)],
  ['POST', '/restaurants/:id/locations', ({ admin, params, body, ownerId }) => admin.addLocation(params.id, body, ownerId), 201],
  ['PATCH', '/restaurants/:id/locations/:locationId', ({ admin, params, body, ownerId }) => admin.updateLocation(params.id, params.locationId, body, ownerId)],
  ['POST', '/restaurants/:id/menu-items', ({ admin, params, body, ownerId }) => admin.createMenuItem(params.id, body, ownerId), 201],
  ['GET', '/menu-items/:id', ({ admin, params }) => admin.getMenuItem(params.id)],
  ['PATCH', '/menu-items/:id', ({ admin, params, body, ownerId }) => admin.updateMenuItem(params.id, body, ownerId)],
  ['POST', '/menu-items/:id/prices', ({ admin, params, body, ownerId }) =>
    admin.applyPrice(params.id, body, ownerId ? { userId: ownerId, fromReport: true } : null), 201],
  ['POST', '/menu-items/:id/prices/withdraw', ({ admin, params, body, ownerId }) => admin.withdrawPrice(params.id, body, ownerId)]
].map(([method, path, handler, createdStatus]) => ({ method, path, handler, createdStatus }));

/** Mã trong đường dẫn (:id, :locationId) phải đúng định dạng, kiểm tra trước khi xét method. */
function validateIdParam(req, res, next, value) {
  if (!ID_PATTERN.test(value)) return next(new ServiceError(400, 'INVALID_REQUEST', 'Mã trong đường dẫn không hợp lệ.'));
  next();
}

/** Xác thực X-Internal-Token; chưa đặt INTERNAL_API_TOKEN thì API tắt (503). */
function createInternalAuth(getContext) {
  return asyncHandler(async (req, res, next) => {
    const context = await getContext();
    if (!context.internalToken || !context.catalogAdmin) {
      return send(res, 503, { success: false, code: 'INTERNAL_API_DISABLED', error: 'API nội bộ chưa bật: đặt INTERNAL_API_TOKEN.' });
    }
    if (!tokenMatches(req.get('x-internal-token'), context.internalToken)) {
      return send(res, 401, { success: false, code: 'UNAUTHORIZED', error: 'Thiếu hoặc sai X-Internal-Token.' });
    }
    res.locals.ctx = context;
    next();
  });
}

/**
 * Router cho /api/internal/v1/*, gắn tại tiền tố đó. getContext trả về { catalogAdmin, internalToken }.
 * Dành cho service khác trong mạng nội bộ: API Gateway không được chuyển tiếp tiền tố này ra ngoài.
 */
function createInternalRouter(getContext, logger = console) {
  const router = express.Router({ caseSensitive: true });
  router.param('id', validateIdParam);
  router.param('locationId', validateIdParam);
  router.use(createInternalAuth(getContext));

  const byPath = new Map();
  for (const definition of ROUTES) {
    byPath.set(definition.path, [...(byPath.get(definition.path) ?? []), definition]);
  }

  for (const [path, definitions] of byPath) {
    const route = router.route(path);
    for (const { method, handler, createdStatus } of definitions) {
      const bodyMiddleware = method === 'GET'
        ? []
        : [requireJson({ code: 'UNSUPPORTED_MEDIA_TYPE' }), jsonBody(MAX_BODY_BYTES)];
      route[method.toLowerCase()](...bodyMiddleware, asyncHandler(async (req, res) => {
        const url = new URL(req.originalUrl, 'http://localhost');
        const { catalogAdmin: admin, authClient, ownerApplications, uploadDir } = res.locals.ctx;
        const reviewer = reportReviewer(req);
        const data = await handler({
          admin, authClient, ownerApplications, uploadDir, res, cookie: req.headers.cookie, params: req.params, body: req.body, url,
          reviewer, ownerId: reviewer?.role === 'USER' ? reviewer.user_id : null
        });
        if (res.headersSent) return;
        const status = createdStatus && data?.changed ? createdStatus : 200;
        send(res, status, { success: true, data });
      }));
    }
    const allow = [...new Set(definitions.map((definition) => definition.method))].join(', ');
    route.all(methodNotAllowed(allow, { code: 'METHOD_NOT_ALLOWED' }));
  }

  router.use((req, res) => send(res, 404, { success: false, code: 'NOT_FOUND', error: 'Không tìm thấy API nội bộ.' }));
  router.use(createErrorHandler({
    logger,
    logLabel: '[restaurant-search] Lỗi API nội bộ:',
    genericError: 'Dịch vụ catalog gặp lỗi. Vui lòng thử lại.',
    mapUnknown: (error) => (error?.code === 'ER_DUP_ENTRY'
      ? { status: 409, body: { success: false, code: 'CONFLICT', error: 'Dữ liệu trùng với bản ghi đã có. Gọi lại để đọc bản hiện tại.' } }
      : null)
  }));
  return router;
}

module.exports = { createInternalRouter, INTERNAL_PREFIX };
