const express = require('express');
const { ServiceError } = require('../errors');
const { ID_PATTERN } = require('../admin/adminValidation');
const { send, asyncHandler, withContext, requireJson, jsonBody, createErrorHandler } = require('../http');
const { readDocuments, sendDocument } = require('./documents');
const { requireActor } = require('./session');
const { createActorRateLimit } = require('./rateLimit');

function createOwnerRouter(getContext, logger) {
  const router = express.Router({ caseSensitive: true, strict: true });
  function validateId(req, res, next, value) {
    if (!ID_PATTERN.test(value)) return next(new ServiceError(400, 'INVALID_REQUEST', 'Mã trong đường dẫn không hợp lệ.'));
    next();
  }
  router.param('id', validateId);
  router.param('menuItemId', validateId);
  router.use(withContext(getContext), asyncHandler(async (req, res, next) => {
    res.locals.actor = await requireActor(res.locals.ctx.authClient, req.headers.cookie, 'USER');
    next();
  }));

  router.post('/applications', createActorRateLimit({ limit: 10 }), asyncHandler(async (req, res) => {
    const form = await readDocuments(req);
    const data = await res.locals.ctx.ownerApplications.submit(res.locals.actor.user_id, form);
    send(res, 201, { success: true, data });
  }));
  router.get('/applications/mine', asyncHandler(async (req, res) => {
    const { searchParams } = new URL(req.originalUrl, 'http://localhost');
    const data = await res.locals.ctx.ownerApplications.list(searchParams, res.locals.actor.user_id);
    send(res, 200, { success: true, data });
  }));
  router.get('/applications/:id/files/:kind', asyncHandler(async (req, res) => {
    const { ownerApplications, uploadDir } = res.locals.ctx;
    const name = await ownerApplications.file(req.params.id, req.params.kind, res.locals.actor);
    await sendDocument(res, uploadDir, name);
  }));

  const json = [requireJson(), jsonBody(16 * 1024)];
  router.get('/restaurants', asyncHandler(async (req, res) => {
    const data = await res.locals.ctx.catalogAdmin.listOwnedRestaurants(res.locals.actor.user_id);
    send(res, 200, { success: true, data });
  }));
  router.get('/restaurants/:id/visit-activity', asyncHandler(async (req, res) => {
    const data = await res.locals.ctx.visitIntents.ownerActivity(res.locals.actor.user_id, req.params.id);
    send(res, 200, { success: true, data });
  }));
  router.patch('/restaurants/:id/operational-info', ...json, asyncHandler(async (req, res) => {
    const data = await res.locals.ctx.catalogAdmin.updateOperationalInfo(req.params.id, req.body, res.locals.actor);
    send(res, 200, { success: true, data });
  }));
  router.post('/restaurants/:id/status', ...json, asyncHandler(async (req, res) => {
    const id = res.locals.actor.user_id;
    const data = await res.locals.ctx.catalogAdmin.setVisibility(req.params.id, {
      visibility_status: req.body?.visibility_status, acted_by: id
    }, id);
    send(res, 200, { success: true, data });
  }));
  router.patch('/restaurants/:id/menu-items/:menuItemId/price', ...json, asyncHandler(async (req, res) => {
    const data = await res.locals.ctx.catalogAdmin.applyPrice(req.params.menuItemId, req.body, {
      restaurantId: req.params.id, userId: res.locals.actor.user_id
    });
    send(res, 200, { success: true, data });
  }));
  router.use(createErrorHandler({
    logger, logLabel: '[restaurant-search] Lỗi API chủ quán:',
    genericError: 'Dịch vụ chủ quán gặp lỗi. Vui lòng thử lại.'
  }));
  return router;
}

module.exports = { createOwnerRouter };
