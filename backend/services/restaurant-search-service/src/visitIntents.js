const { randomUUID } = require('node:crypto');
const express = require('express');
const { ID_PATTERN } = require('./admin/adminValidation');
const { ServiceError } = require('./errors');
const { visitClosingTime } = require('./operationalInfo');
const { activityBoundaries, formatVisitActivity } = require('./visitActivity');
const { requireActor } = require('./owner/session');
const { createActorRateLimit } = require('./owner/rateLimit');
const { send, asyncHandler, withContext, requireJson, jsonBody, createErrorHandler } = require('./http');

const MINUTE = 60000;
const DWELL_MINUTES = [15, 30, 45, 60];
const invalid = (message) => new ServiceError(400, 'INVALID_VISIT_INTENT', message);
const missing = () => new ServiceError(404, 'VISIT_NOT_FOUND', 'Không tìm thấy lượt ăn.');
const view = (row) => row && ({
  intent_id: row.intent_id, restaurant_id: row.restaurant_id, status: row.status,
  created_at: new Date(row.created_at).toISOString(),
  arrival_at: new Date(row.arrival_at).toISOString(),
  expires_at: new Date(row.expires_at).toISOString(), dwell_minutes: row.dwell_minutes
});

function createVisitIntents({ repository, now = () => new Date() }) {
  const restaurantMissing = () => new ServiceError(404, 'RESTAURANT_NOT_FOUND', 'Không tìm thấy quán.');

  async function counts(ids) {
    const timestamp = now();
    const entries = await repository.listOperationalInfo(ids);
    const openIds = [...entries].filter(([, row]) => visitClosingTime(row.restaurant, row.hours, timestamp) !== null)
      .map(([id]) => id);
    const open = new Set(openIds);
    const values = await repository.listVisitCounts(openIds, timestamp);
    return [...entries.keys()].map((restaurant_id) => ({
      restaurant_id, count: values.get(restaurant_id) ?? 0, can_confirm: open.has(restaurant_id)
    }));
  }

  return {
    async count(restaurantId) {
      const [row] = await counts([restaurantId]);
      if (!row) throw restaurantMissing();
      return { count: row.count, can_confirm: row.can_confirm };
    },
    counts,
    async ownerActivity(userId, restaurantId) {
      return repository.transaction(async (tx) => {
        const restaurant = await tx.getRestaurant(restaurantId, { lock: true });
        if (!restaurant) throw restaurantMissing();
        if (restaurant.owner_user_id !== userId) {
          throw new ServiceError(403, 'RESTAURANT_NOT_OWNED', 'Bạn không phải chủ của quán này.');
        }
        const timestamp = now();
        const isOpen = visitClosingTime(restaurant, await tx.listHours(restaurantId), timestamp) !== null;
        const visits = isOpen ? await tx.countVisitActivity(restaurantId, activityBoundaries(timestamp)) : new Map();
        return formatVisitActivity(restaurantId, timestamp, isOpen, visits);
      });
    },

    async mine(userId) {
      return view(await repository.findActiveVisit(userId, now()));
    },

    async confirm(userId, body) {
      const { restaurant_id: restaurantId, travel_minutes: travel, dwell_minutes: dwell } = body ?? {};
      if (typeof restaurantId !== 'string' || !ID_PATTERN.test(restaurantId)) throw invalid('Mã quán không hợp lệ.');
      if (typeof travel !== 'number' || !Number.isFinite(travel)) throw invalid('Thời gian đi phải là số phút hợp lệ.');
      if (!DWELL_MINUTES.includes(dwell)) throw invalid('Chọn thời gian ăn 15, 30, 45 hoặc 60 phút.');

      for (let attempt = 1; ; attempt++) {
        try {
          return await repository.transaction(async (tx) => {
            const restaurant = await tx.getRestaurant(restaurantId, { lock: true });
            if (!restaurant) throw restaurantMissing();
            const hours = await tx.listHours(restaurantId);
            const timestamp = now();
            const closing = visitClosingTime(restaurant, hours, timestamp);
            if (closing === null) {
              throw new ServiceError(409, 'RESTAURANT_NOT_OPEN', 'Quán cần đang mở cửa và có lịch hoạt động để xác nhận.');
            }
            const arrival = timestamp.getTime() + Math.min(120, Math.max(0, travel)) * MINUTE;
            if (arrival >= closing) {
              throw new ServiceError(409, 'ARRIVAL_AFTER_CLOSING', 'Quán sẽ đóng cửa trước hoặc đúng lúc bạn đến.');
            }
            const intent = {
              intent_id: randomUUID(), restaurant_id: restaurant.restaurant_id, user_id: userId, status: 'ACTIVE',
              created_at: timestamp, arrival_at: new Date(arrival),
              expires_at: new Date(Math.min(arrival + dwell * MINUTE, closing)), dwell_minutes: dwell
            };
            await tx.replaceActiveVisit(intent);
            return view(intent);
          });
        } catch (error) {
          if (attempt === 3 || !['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK'].includes(error.code)) throw error;
        }
      }
    },

    async end(userId, id, status) {
      return repository.transaction(async (tx) => {
        const row = await tx.endVisit(id, userId, status, now());
        if (!row) throw missing();
        if (row.status !== status) throw new ServiceError(409, 'VISIT_INACTIVE', 'Lượt ăn đã hết hạn hoặc đã được thay thế.');
        return view(row);
      });
    }
  };
}

function createVisitRouter(getContext, logger) {
  const router = express.Router({ caseSensitive: true, strict: true });
  router.param('id', (req, res, next, id) => {
    if (!ID_PATTERN.test(id)) return next(invalid('Mã trong đường dẫn không hợp lệ.'));
    next();
  });
  router.use(withContext(getContext));
  router.get('/count/:id', asyncHandler(async (req, res) => {
    send(res, 200, { success: true, data: await res.locals.ctx.visitIntents.count(req.params.id) });
  }));
  router.get('/counts', asyncHandler(async (req, res) => {
    const ids = new URL(req.originalUrl, 'http://localhost').searchParams.getAll('id');
    if (!ids.length || ids.length > 80 || ids.some((id) => !ID_PATTERN.test(id))) {
      throw invalid('Cần danh sách mã quán hợp lệ, tối đa 80 quán.');
    }
    send(res, 200, { success: true, data: await res.locals.ctx.visitIntents.counts([...new Set(ids)]) });
  }));
  router.use(asyncHandler(async (req, res, next) => {
    res.locals.actor = await requireActor(res.locals.ctx.authClient, req.headers.cookie, 'USER');
    next();
  }));
  router.get('/mine', asyncHandler(async (req, res) => {
    send(res, 200, { success: true, data: await res.locals.ctx.visitIntents.mine(res.locals.actor.user_id) });
  }));
  const limitWrites = createActorRateLimit({ limit: 30 });
  router.post('/', limitWrites, requireJson(), jsonBody(4096), asyncHandler(async (req, res) => {
    send(res, 201, { success: true, data: await res.locals.ctx.visitIntents.confirm(res.locals.actor.user_id, req.body) });
  }));
  for (const [action, status] of [['complete', 'COMPLETED'], ['cancel', 'CANCELLED']]) {
    router.post(`/:id/${action}`, limitWrites, asyncHandler(async (req, res) => {
      send(res, 200, { success: true, data: await res.locals.ctx.visitIntents.end(res.locals.actor.user_id, req.params.id, status) });
    }));
  }
  router.use(createErrorHandler({
    logger, logLabel: '[restaurant-search] Lỗi lượt ăn:', genericError: 'Chưa xử lý được lượt ăn. Vui lòng thử lại.'
  }));
  return router;
}

module.exports = { createVisitIntents, createVisitRouter };
