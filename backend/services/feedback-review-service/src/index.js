const { randomUUID } = require('node:crypto');
const express = require('express');
const { createServicePool, usesMysql } = require('../../../database/pool');
const { reply, fail, jsonBody, methodNotAllowed, listenService } = require('../../../lib/http');

const pool = createServicePool('feedback');
const { openFeedbackStore } = require('./store');
const { openCatalogClient, hasCoords } = require('./catalog');
const { openAuthClient } = require('../../../lib/auth-client');
const { ADMIN_ONLY_TYPES, canModerate, submitPending, operationalPayload } = require('./moderation');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTRIBUTION_TYPES = ['NEW_RESTAURANT', 'RESTAURANT_CORRECTION', 'MENU_CORRECTION', 'CLOSED_REPORT', 'OPERATIONAL_INFO_REPORT'];
const PAYLOAD_RULES = {
  NEW_RESTAURANT: { required: ['name', 'address'], anyOf: [] },
  RESTAURANT_CORRECTION: { required: [], anyOf: ['name', 'address', 'phone', 'note'] },
  MENU_CORRECTION: { required: [], anyOf: ['dishName', 'dishPrice', 'note'] },
  OPERATIONAL_INFO_REPORT: { required: [], anyOf: [] },
  CLOSED_REPORT: { required: [], anyOf: [] }
};
const TEXT_FIELDS = ['name', 'address', 'phone', 'openUntil', 'dishName', 'dishDescription', 'note'];

const optionalJsonBody = (req, res, next) =>
  (req.get('Transfer-Encoding') || (req.get('Content-Length') && req.get('Content-Length') !== '0'))
    ? jsonBody[0](req, res, () => jsonBody[1](req, res, () => jsonBody[2](req, res, next))) : (req.body = {}, next());

function evidenceLink(value) {
  if (value != null && typeof value !== 'string') {
    throw { status: 400, publicMessage: 'Liên kết minh chứng phải là chuỗi.' };
  }
  const link = typeof value === 'string' ? value.trim() : '';
  if (!link) return null;
  let url;
  try { url = new URL(link); } catch { /* trả lỗi chung bên dưới */ }
  if (link.length > 512 || !url || !['http:', 'https:'].includes(url.protocol)) {
    throw { status: 400, publicMessage: 'Liên kết minh chứng cần dùng HTTP hoặc HTTPS và tối đa 512 ký tự.' };
  }
  return link;
}

function formatMonthYear(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`;
}

function formatK(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 'No price';
  return num % 1000 === 0 ? `${num / 1000}k` : `${num.toLocaleString('vi-VN')}đ`;
}

function isGoongLocation(loc) {
  return loc && typeof loc === 'object' && !Array.isArray(loc) &&
    loc.provider === 'GOONG' && typeof loc.provider_place_id === 'string' && Boolean(loc.provider_place_id.trim()) &&
    typeof loc.address_text === 'string' && Boolean(loc.address_text.trim()) &&
    Number.isFinite(Date.parse(loc.geocoded_at)) && hasCoords(loc.latitude, loc.longitude);
}

function sanitizePayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = Object.create(null);
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'schema_version' || v === undefined || v === null) continue;
    if (typeof v === 'string') {
      if (v.trim()) out[k] = v.trim();
    } else {
      out[k] = v;
    }
  }
  return out;
}

function validatePayload(type, payload) {
  if (!CONTRIBUTION_TYPES.includes(type)) {
    return type === 'PRICE_CORRECTION'
      ? 'Đề xuất giá cho món đã có phải gửi qua /api/v1/price-reports.'
      : `contribution_type không hợp lệ: ${type}`;
  }
  if (!payload) return 'payload phải là đối tượng JSON.';
  if (type === 'RESTAURANT_CORRECTION' && Object.hasOwn(payload, 'openUntil')) {
    return 'Hãy gửi giờ mở cửa qua báo cáo thông tin vận hành.';
  }
  if (type === 'OPERATIONAL_INFO_REPORT') {
    try { operationalPayload(payload); }
    catch (error) { return error.message; }
  }
  const rules = PAYLOAD_RULES[type];
  for (const k of rules.required) {
    if (!payload[k]) return `Thiếu trường bắt buộc "${k}".`;
  }
  if (rules.anyOf.length && !rules.anyOf.some((k) => payload[k] !== undefined && payload[k] !== '')) {
    return `Cần nhập ít nhất một trong các trường: ${rules.anyOf.join(', ')}.`;
  }
  for (const k of TEXT_FIELDS) {
    if (payload[k] !== undefined && (typeof payload[k] !== 'string' || payload[k].length > 500)) {
      return `Trường "${k}" phải là chuỗi tối đa 500 ký tự.`;
    }
  }
  if (payload.dishPrice !== undefined) {
    const p = Number(payload.dishPrice);
    if (!Number.isInteger(p) || p < 0) return 'dishPrice phải là số nguyên VNĐ >= 0.';
    payload.dishPrice = p;
  }
  if (payload.latitude !== undefined && (!Number.isFinite(Number(payload.latitude)) || Math.abs(Number(payload.latitude)) > 90)) {
    return 'latitude phải từ -90 đến 90.';
  }
  if (payload.longitude !== undefined && (!Number.isFinite(Number(payload.longitude)) || Math.abs(Number(payload.longitude)) > 180)) {
    return 'longitude phải từ -180 đến 180.';
  }
  if (payload.location !== undefined && (!isGoongLocation(payload.location) || (payload.address && payload.location.address_text !== payload.address))) {
    return 'Địa điểm Goong trong location không hợp lệ hoặc không khớp address.';
  }
  return null;
}

function resolveLocation(address, payload = {}, edited = {}) {
  const manual = edited.latitude !== undefined && edited.latitude !== '' || edited.longitude !== undefined && edited.longitude !== '';
  const goong = manual ? null : (edited.location ?? payload.location);
  if (isGoongLocation(goong) && goong.address_text === address) {
    return { ...goong, address_text: address, latitude: Number(goong.latitude), longitude: Number(goong.longitude) };
  }
  const src = manual ? edited : (address === payload.address ? payload : {});
  return {
    provider: 'MANUAL',
    provider_place_id: null,
    address_text: address,
    latitude: src.latitude === '' || src.latitude === undefined || src.latitude === null ? NaN : Number(src.latitude),
    longitude: src.longitude === '' || src.longitude === undefined || src.longitude === null ? NaN : Number(src.longitude)
  };
}

function selectFeaturedReview(reviews, restaurant = null) {
  const published = reviews.filter((r) => r.status === 'PUBLISHED' && r.body?.trim());
  if (published.length) {
    const rich = published.filter((r) => r.rating >= 4 && r.body.trim().length >= 12);
    const [top] = (rich.length ? rich : published).slice().sort((a, b) =>
      b.rating - a.rating || Date.parse(b.created_at) - Date.parse(a.created_at)
    );
    return {
      review_id: top.review_id,
      quote: top.body,
      rating: top.rating,
      date: top.date,
      author: top.author,
      created_at: top.created_at
    };
  }
  if (restaurant && restaurant.source_type !== 'GOONG' && restaurant.description) {
    return null;
  }
  return null;
}

function createFeedbackRouter({
  store = openFeedbackStore(pool),
  catalog = openCatalogClient(),
  authUrl,
  auth = openAuthClient(authUrl)
} = {}) {
  const router = express.Router();
  async function resolveActor(req, roles) {
    for (const role of roles) {
      const actor = await auth.session(req.headers.cookie, role);
      if (actor) return actor;
    }
    return null;
  }

  const requireUser = async (req, res, next) => {
    const actor = await resolveActor(req, ['USER', 'ADMIN']);
    if (!actor) return fail(res, 401, 'Bạn cần đăng nhập để thực hiện thao tác này. Khách (Guest) không có bản ghi APP_USER.');
    if (actor.role === 'ADMIN') return fail(res, 403, 'Tài khoản Quản trị viên (ADMIN) chỉ dùng để kiểm duyệt.');
    if (actor.account_status !== 'ACTIVE') return fail(res, 403, `Tài khoản đang ở trạng thái ${actor.account_status}.`);
    res.locals.user = actor;
    next();
  };

  const requireAdmin = async (req, res, next) => {
    const actor = await resolveActor(req, ['ADMIN']);
    if (!actor) return fail(res, 401, 'Bạn cần đăng nhập tài khoản Quản trị viên (ADMIN).');
    if (actor.role !== 'ADMIN') return fail(res, 403, 'Chỉ tài khoản ADMIN mới có quyền kiểm duyệt.');
    if (actor.account_status !== 'ACTIVE') return fail(res, 403, `Tài khoản Admin đang ${actor.account_status}.`);
    res.locals.admin = actor;
    next();
  };

  const requireModerator = async (req, res, next) => {
    const portal = req.query.portal;
    if (portal !== undefined && !['admin', 'owner'].includes(portal)) return fail(res, 400, 'Trang duyệt phản hồi không hợp lệ.');
    const roles = portal === 'owner' ? ['USER'] : portal === 'admin' ? ['ADMIN'] : ['ADMIN', 'USER'];
    for (const role of roles) {
      const actor = await auth.session(req.headers.cookie, role);
      if (actor?.role === role && actor.account_status === 'ACTIVE') {
        res.locals.reviewer = actor;
        return next();
      }
    }
    return fail(res, 401, 'Bạn cần đăng nhập để duyệt phản hồi.');
  };

  async function assertCanModerate(actor, type, restaurantId) {
    const owners = actor.role === 'USER' && !ADMIN_ONLY_TYPES.includes(type) && restaurantId
      ? await catalog.getRestaurantOwners([restaurantId]) : null;
    if (!canModerate(actor, type, owners?.get(restaurantId))) {
      throw { status: 403, publicMessage: 'Bạn không có quyền duyệt phản hồi này.' };
    }
  }

  async function adminQueueScope(query) {
    if (query.scope === 'all') return undefined;
    if (query.scope !== undefined && query.scope !== 'assigned') throw { status: 400, publicMessage: 'Bộ lọc hàng đợi không hợp lệ.' };
    const owners = await catalog.getRestaurantOwners(await store.moderationRestaurantIds());
    return { exclude: [...owners].filter(([, owner]) => owner).map(([id]) => id) };
  }

  async function resolveUserNames(ids) {
    const names = await auth.users(ids);
    const missing = ids.filter((id) => id && !names.has(id));
    const demoNames = await store.findDemoUsers?.(missing);
    return new Map([...(demoNames ?? []), ...names]);
  }

  async function enrichReviews(rows) {
    const userMap = await resolveUserNames(rows.map((r) => r.author_user_id));
    return rows.map((r) => ({
      ...r,
      comment: r.body,
      author: userMap.get(r.author_user_id)?.display_name || 'Người dùng',
      date: formatMonthYear(r.created_at)
    }));
  }

  async function enrichPriceReports(rows) {
    if (!rows.length) return [];
    const [cat, userMap] = await Promise.all([
      catalog.batchLookup({
        menuItemIds: rows.map((r) => r.menu_item_id),
        priceAssertionIds: rows.map((r) => r.price_assertion_id).filter(Boolean)
      }),
      resolveUserNames(rows.flatMap((r) => [r.submitted_by, r.reviewed_by]))
    ]);
    return rows.map((pr) => {
      const item = cat.menuItems.get(pr.menu_item_id);
      const rest = cat.restaurants.get(pr.restaurant_id);
      const refAssertion = pr.price_assertion_id && cat.priceAssertions.get(pr.price_assertion_id);
      const curAssertion = cat.currentPrices.get(pr.menu_item_id);
      return {
        ...pr,
        restaurant_name: rest?.name || 'Quán ăn',
        menu_item_name: item?.name || 'Món ăn',
        reported_wrong_price: refAssertion ? Number(refAssertion.min_price) : null,
        current_price: curAssertion ? Number(curAssertion.min_price) : null,
        submitted_by_name: userMap.get(pr.submitted_by)?.display_name || 'Người dùng',
        reviewed_by_name: pr.reviewed_by ? (userMap.get(pr.reviewed_by)?.display_name || 'Người duyệt') : null
      };
    });
  }

  async function enrichContributions(rows) {
    if (!rows.length) return [];
    const [cat, userMap] = await Promise.all([
      catalog.batchLookup({ restaurantIds: rows.map((c) => c.restaurant_id).filter(Boolean) }),
      resolveUserNames(rows.flatMap((c) => [c.submitted_by, c.reviewed_by]))
    ]);
    return rows.map((c) => ({
      ...c,
      submitted_by_name: userMap.get(c.submitted_by)?.display_name || 'Người dùng',
      reviewed_by_name: c.reviewed_by ? (userMap.get(c.reviewed_by)?.display_name || 'Người duyệt') : null,
      restaurant_name: (c.restaurant_id && cat.restaurants.get(c.restaurant_id)?.name) || c.payload?.name || null
    }));
  }

  // Healthcheck
  router.get('/api/v1/feedback/health', (_req, res) =>
    reply(res, 200, {
      success: true,
      data: { service: 'feedback-review-service', owned_tables: ['REVIEW', 'PRICE_REPORT', 'CONTRIBUTION', 'AUDIT_EVENT'] }
    })
  );

  // ===========================================================================
  // 1. REVIEWS & FEATURED QUOTE (UC-09)
  // ===========================================================================
  router.get('/api/v1/restaurants/:restaurantId/reviews', async (req, res) => {
    const rest = await catalog.getRestaurant(req.params.restaurantId);
    if (!rest && !UUID_RE.test(req.params.restaurantId)) return fail(res, 404, 'Không tìm thấy quán ăn.');
    const restaurantId = rest?.restaurant_id || req.params.restaurantId;

    const rows = await store.listReviews({ restaurantId, status: 'PUBLISHED', limit: req.query.limit, offset: req.query.offset });
    const reviews = await enrichReviews(rows);
    const reviewCount = reviews.length;
    const rating = reviewCount ? Number((reviews.reduce((s, r) => s + r.rating, 0) / reviewCount).toFixed(1)) : 0;

    return reply(res, 200, {
      success: true,
      data: {
        restaurant_id: restaurantId,
        restaurant_name: rest?.name || null,
        is_verified: Boolean(rest?.verified_at),
        verified_at: rest?.verified_at || null, // Không lộ verified_by cho khách công khai
        rating,
        reviewCount,
        featuredReview: selectFeaturedReview(reviews, rest),
        reviews
      }
    });
  });

  router.post('/api/v1/reviews/stats', jsonBody, async (req, res) => {
    const ids = req.body.restaurant_ids || req.body.restaurantIds;
    if (!Array.isArray(ids)) return fail(res, 400, 'restaurant_ids phải là một mảng.');
    if (!ids.length) return reply(res, 200, { success: true, data: [] });
    const rows = await store.listReviews({ restaurantIds: ids, status: 'PUBLISHED', limit: 500 });
    const data = [];
    for (const id of [...new Set(ids)]) {
      const list = rows.filter((r) => r.restaurant_id === id);
      if (!list.length) continue;
      data.push({
        restaurant_id: id,
        rating: Number((list.reduce((s, r) => s + r.rating, 0) / list.length).toFixed(1)),
        review_count: list.length
      });
    }
    return reply(res, 200, { success: true, data });
  });

  router.post('/api/v1/reviews/summaries', jsonBody, async (req, res) => {
    const ids = req.body.restaurant_ids || req.body.restaurantIds;
    if (!Array.isArray(ids)) return fail(res, 400, 'restaurant_ids phải là một mảng.');
    if (!ids.length) return reply(res, 200, { success: true, data: {} });
    const rows = await store.listReviews({ restaurantIds: ids, status: 'PUBLISHED', limit: 500 });
    const enriched = await enrichReviews(rows);
    const summaries = {};
    for (const id of ids) {
      const list = enriched.filter((r) => r.restaurant_id === id);
      const count = list.length;
      summaries[id] = {
        restaurant_id: id,
        rating: count ? Number((list.reduce((s, r) => s + r.rating, 0) / count).toFixed(1)) : 0,
        reviewCount: count,
        featuredReview: selectFeaturedReview(list)
      };
    }
    return reply(res, 200, { success: true, data: summaries });
  });

  const handleSubmitReview = async (req, res) => {
    const targetId = req.params.restaurantId || req.body.restaurant_id || req.body.restaurantId;
    if (!targetId) return fail(res, 400, 'Thiếu restaurant_id.');
    const rest = await catalog.getRestaurant(targetId, { verifyOwnership: true });
    if (!rest || rest.visibility_status !== 'PUBLISHED') {
      return fail(res, 400, 'Chỉ có thể đánh giá quán đang ở trạng thái PUBLISHED.');
    }
    if (rest.owner_user_id === res.locals.user.user_id) {
      return fail(res, 403, 'Chủ quán không thể đánh giá quán của mình.');
    }

    const rating = Number(req.body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return fail(res, 400, 'Số sao đánh giá phải là số nguyên từ 1 đến 5.');
    }
    const body = String(req.body.body ?? req.body.comment ?? '').trim();
    if (!body || body.length > 1000) {
      return fail(res, 400, 'Nội dung đánh giá phải từ 1 đến 1000 ký tự.');
    }

    const now = new Date();
    const created = await store.insertReview({
      review_id: randomUUID(),
      restaurant_id: rest.restaurant_id,
      author_user_id: res.locals.user.user_id, // Luôn lấy từ phiên xác thực, bỏ qua author_user_id trong body
      rating,
      body,
      status: 'PUBLISHED',
      created_at: now,
      updated_at: now
    });
    if (!created) return fail(res, 409, 'Bạn đã đánh giá quán này rồi (tối đa 1 đánh giá cho mỗi quán).');
    const [enriched] = await enrichReviews([created]);
    return reply(res, 201, { success: true, data: enriched });
  };

  router.get('/api/v1/reviews', async (req, res) => {
    const admin = await resolveActor(req, ['ADMIN']);
    const status = admin ? (req.query.status || 'PUBLISHED') : 'PUBLISHED';
    const rows = await store.listReviews({
      restaurantId: req.query.restaurant_id || req.query.restaurantId,
      status,
      limit: req.query.limit,
      offset: req.query.offset
    });
    return reply(res, 200, { success: true, data: await enrichReviews(rows) });
  });
  router.post('/api/v1/reviews', requireUser, jsonBody, handleSubmitReview);
  router.post('/api/v1/restaurants/:restaurantId/reviews', requireUser, jsonBody, handleSubmitReview);
  router.all('/api/v1/reviews', methodNotAllowed('GET', 'POST'));

  router.patch('/api/v1/reviews/:reviewId/status', requireAdmin, jsonBody, async (req, res) => {
    const nextStatus = String(req.body.status || '').trim().toUpperCase();
    if (!['PUBLISHED', 'HIDDEN', 'REJECTED'].includes(nextStatus)) {
      return fail(res, 400, 'status phải là PUBLISHED, HIDDEN hoặc REJECTED.');
    }
    const updated = await store.transaction(async (tx) => {
      const existing = await tx.findReview(req.params.reviewId, true);
      if (!existing) throw { status: 404, publicMessage: 'Không tìm thấy đánh giá.' };
      const now = new Date();
      const row = await tx.updateReviewStatus(req.params.reviewId, nextStatus, now);
      await tx.insertAuditEvent({
        audit_event_id: randomUUID(),
        actor_user_id: res.locals.admin.user_id,
        entity_type: 'REVIEW',
        entity_id: row.review_id,
        action: `MODERATE_REVIEW_${nextStatus}`,
        before_data: { status: existing.status },
        after_data: { status: nextStatus, review_note: String(req.body.review_note || req.body.reviewNote || '').trim() || null },
        occurred_at: now
      });
      return row;
    });
    const [enriched] = await enrichReviews([updated]);
    return reply(res, 200, { success: true, data: enriched });
  });

  // ===========================================================================
  // 2. PRICE REPORTS (UC-08 & UC-12)
  // ===========================================================================
  router.get('/api/v1/price-reports', requireAdmin, async (req, res) => {
    const { rows, counts } = await store.listPriceReports({
      moderationStatus: req.query.moderation_status || req.query.status,
      reportType: req.query.report_type,
      menuItemId: req.query.menu_item_id,
      scope: await adminQueueScope(req.query),
      limit: req.query.limit,
      offset: req.query.offset
    });
    return reply(res, 200, { success: true, data: await enrichPriceReports(rows), meta: { counts } });
  });

  router.post('/api/v1/price-reports', requireUser, jsonBody, async (req, res) => {
    const menuItemId = String(req.body.menu_item_id || req.body.menuItemId || '').trim();
    if (!UUID_RE.test(menuItemId)) return fail(res, 400, 'menu_item_id không hợp lệ.');

    const bundle = await catalog.getMenuItemWithPrice(menuItemId);
    if (!bundle?.menuItem || bundle.menuItem.status !== 'ACTIVE') {
      return fail(res, 404, 'Không tìm thấy món ăn đang hoạt động.');
    }
    const restId = req.body.restaurant_id || req.body.restaurantId;
    if (restId && restId !== bundle.menuItem.restaurant_id) {
      return fail(res, 400, 'Món ăn không thuộc quán đang chọn.');
    }

    const assertionId = bundle.currentAssertion?.price_assertion_id || null;
    const reportType = assertionId ? 'WRONG_PRICE' : 'MISSING_PRICE';

    const rawPrice = req.body.observed_price ?? req.body.observedPrice;
    const hasPrice = rawPrice !== undefined && rawPrice !== null && rawPrice !== '';
    const observedPrice = hasPrice ? Number(rawPrice) : null;
    if (observedPrice !== null && (!Number.isInteger(observedPrice) || observedPrice < 0)) {
      return fail(res, 400, 'Giá đề xuất (observed_price) phải là số nguyên VNĐ >= 0.');
    }
    if (reportType === 'MISSING_PRICE' && observedPrice === null) {
      return fail(res, 400, 'Báo cáo bổ sung giá (MISSING_PRICE) cần nhập observed_price.');
    }

    const comment = String(req.body.comment || '').trim() ||
      (reportType === 'WRONG_PRICE'
        ? `Báo sai giá món "${bundle.menuItem.name}" (đang hiển thị: ${formatK(bundle.currentAssertion.min_price)})`
        : `Bổ sung giá cho món "${bundle.menuItem.name}" (đang No price)`);
    const evidenceUri = evidenceLink(req.body.evidence_uri ?? req.body.evidenceUri);

    const created = await submitPending(store, 'price', {
      price_report_id: randomUUID(),
      restaurant_id: bundle.menuItem.restaurant_id,
      menu_item_id: menuItemId,
      price_assertion_id: assertionId,
      submitted_by: res.locals.user.user_id, // Luôn lấy từ phiên xác thực
      report_type: reportType,
      observed_price: observedPrice,
      comment: comment.slice(0, 500),
      evidence_uri: evidenceUri,
      moderation_status: 'PENDING',
      submitted_at: new Date()
    });
    const [enriched] = await enrichPriceReports([created]);
    return reply(res, 201, { success: true, data: enriched });
  });
  router.all('/api/v1/price-reports', methodNotAllowed('GET', 'POST'));

  const handleModeratePriceReport = (forcedDecision = null) => async (req, res) => {
    const decision = String(forcedDecision || req.body.decision || 'APPROVED').trim().toUpperCase();
    if (!['APPROVED', 'REJECTED'].includes(decision)) return fail(res, 400, 'Quyết định phải là APPROVED hoặc REJECTED.');
    const clearToNoPrice = req.body.clear_to_no_price ?? req.body.clearToNoPrice ?? false;
    if (typeof clearToNoPrice !== 'boolean') return fail(res, 400, 'Tùy chọn gỡ giá phải là có hoặc không.');
    const noteInput = String(req.body.review_note ?? req.body.reviewNote ?? '').trim();
    if (noteInput.length > 500) return fail(res, 400, 'Ghi chú duyệt tối đa 500 ký tự.');
    const reviewer = res.locals.reviewer;
    const reviewerId = reviewer.user_id;
    const actorType = reviewer.role === 'ADMIN' ? 'ADMIN' : 'OWNER';

    const result = await store.transaction(async (tx) => {
      const report = await tx.findPriceReport(req.params.priceReportId, true);
      if (!report) throw { status: 404, publicMessage: 'Không tìm thấy báo cáo giá.' };
      await assertCanModerate(reviewer, report.report_type, report.restaurant_id);
      if (report.moderation_status !== 'PENDING') {
        throw { status: 409, publicMessage: `Báo cáo giá đã được xử lý (${report.moderation_status}).` };
      }

      const now = new Date();
      const nowIso = now.toISOString();

      if (decision === 'REJECTED') {
        const reviewNote = noteInput || 'Bằng chứng chưa đủ tin cậy';
        const updated = await tx.updatePriceReportModeration(report.price_report_id, {
          moderationStatus: 'REJECTED', reviewedBy: reviewerId, reviewNote, reviewedAt: now
        });
        await tx.insertAuditEvent({
          audit_event_id: randomUUID(), actor_user_id: reviewerId,
          entity_type: 'PRICE_REPORT', entity_id: report.price_report_id,
          action: 'MODERATE_PRICE_REPORT_REJECTED',
          before_data: { moderation_status: 'PENDING' },
          after_data: { moderation_status: 'REJECTED', reviewed_by: reviewerId, review_note: reviewNote, reviewed_at: nowIso },
          occurred_at: now
        });
        return { report: updated, priceAssertion: null, clearedToNoPrice: false };
      }

      // Kiểm tra toàn vẹn: price_assertion_id thuộc đúng menu_item_id (vẫn duyệt được dù giá lúc báo đã thành lịch sử!)
      if (report.price_assertion_id) {
        const ref = await catalog.getPriceAssertion(report.price_assertion_id, report.menu_item_id);
        if (!ref || ref.menu_item_id !== report.menu_item_id) {
          throw { status: 422, publicMessage: 'Lỗi toàn vẹn: price_assertion_id không thuộc đúng menu_item_id.' };
        }
      }

      if (clearToNoPrice) {
        const catRes = await catalog.clearMenuItemPrice({ menuItemId: report.menu_item_id, adminUserId: reviewerId, effectiveAt: nowIso, reviewer });
        const reviewNote = noteInput || 'Đã gỡ giá sai về chưa có giá';
        const updated = await tx.updatePriceReportModeration(report.price_report_id, {
          moderationStatus: 'APPROVED', reviewedBy: reviewerId, reviewNote, reviewedAt: now
        });
        await tx.insertAuditEvent({
          audit_event_id: randomUUID(), actor_user_id: reviewerId,
          entity_type: 'PRICE_REPORT', entity_id: report.price_report_id,
          action: 'MODERATE_PRICE_REPORT_APPROVED_CLEAR',
          before_data: { moderation_status: 'PENDING' },
          after_data: { moderation_status: 'APPROVED', reviewed_by: reviewerId, review_note: reviewNote, reviewed_at: nowIso },
          occurred_at: now
        });
        if (catRes.previousCurrent) {
          await tx.insertAuditEvent({
            audit_event_id: randomUUID(), actor_user_id: reviewerId,
            entity_type: 'PRICE_ASSERTION', entity_id: catRes.previousCurrent.price_assertion_id,
            action: actorType + '_CLEAR_PRICE_TO_NO_PRICE',
            before_data: { is_current: true, min_price: Number(catRes.previousCurrent.min_price) },
            after_data: { is_current: false, result: 'NO_PRICE' },
            occurred_at: now
          });
        }
        return { report: updated, priceAssertion: null, clearedToNoPrice: true };
      }

      const rawVerified = req.body.verified_price ?? req.body.verifiedPrice;
      const minPrice = rawVerified !== undefined && rawVerified !== null && rawVerified !== ''
        ? Number(rawVerified)
        : report.observed_price;
      if (minPrice === null || !Number.isInteger(minPrice) || minPrice < 0) {
        throw { status: 400, publicMessage: 'Vui lòng nhập mức giá nguyên VNĐ hợp lệ (>= 0).' };
      }
      const maxPrice = req.body.max_price !== undefined ? Number(req.body.max_price) : minPrice;
      if (!Number.isInteger(maxPrice) || maxPrice < minPrice) {
        throw { status: 400, publicMessage: 'max_price phải lớn hơn hoặc bằng min_price.' };
      }

      const catRes = await catalog.applyApprovedPrice({
        menuItemId: report.menu_item_id, minPrice, maxPrice, currency: 'VND',
        sourceType: report.evidence_uri ? 'COMMUNITY_EVIDENCE' : 'PRICE_REPORT',
        sourceReference: report.price_report_id,
        referencedPriceAssertionId: report.price_assertion_id,
        adminUserId: reviewerId, effectiveAt: nowIso, reviewer
      });

      const reviewNote = noteInput || `Đã xác minh & cập nhật giá hiển thị: ${formatK(minPrice)}`;
      const updated = await tx.updatePriceReportModeration(report.price_report_id, {
        moderationStatus: 'APPROVED', reviewedBy: reviewerId, reviewNote, reviewedAt: now
      });

      await tx.insertAuditEvent({
        audit_event_id: randomUUID(), actor_user_id: reviewerId,
        entity_type: 'PRICE_REPORT', entity_id: report.price_report_id,
        action: 'MODERATE_PRICE_REPORT_APPROVED',
        before_data: { moderation_status: 'PENDING' },
        after_data: { moderation_status: 'APPROVED', reviewed_by: reviewerId, review_note: reviewNote, reviewed_at: nowIso },
        occurred_at: now
      });
      await tx.insertAuditEvent({
        audit_event_id: randomUUID(), actor_user_id: reviewerId,
        entity_type: 'PRICE_ASSERTION', entity_id: catRes.assertion.price_assertion_id,
        action: actorType + '_UPDATE_PRICE',
        before_data: catRes.previousCurrent
          ? { price_assertion_id: catRes.previousCurrent.price_assertion_id, is_current: false, min_price: Number(catRes.previousCurrent.min_price) }
          : { min_price: null },
        after_data: { is_current: true, min_price: minPrice, max_price: maxPrice, currency: 'VND', via_price_report_id: report.price_report_id },
        occurred_at: now
      });
      if (reviewer.role === 'ADMIN' && catRes.restaurant) {
        await tx.insertAuditEvent({
          audit_event_id: randomUUID(), actor_user_id: reviewerId,
          entity_type: 'RESTAURANT', entity_id: catRes.restaurant.restaurant_id,
          action: 'ADMIN_REFRESH_RESTAURANT_VERIFICATION',
          before_data: catRes.verificationBefore || null,
          after_data: { verified_at: catRes.restaurant.verified_at, verified_by: reviewerId, via_price_report_id: report.price_report_id },
          occurred_at: now
        });
      }

      return { report: updated, priceAssertion: catRes.assertion, clearedToNoPrice: false };
    });

    const [enriched] = await enrichPriceReports([result.report]);
    return reply(res, 200, { success: true, data: { ...result, report: enriched } });
  };

  router.patch('/api/v1/price-reports/:priceReportId/moderation', requireModerator, optionalJsonBody, handleModeratePriceReport(null));
  router.post('/api/v1/price-reports/:priceReportId/verify', requireModerator, optionalJsonBody, handleModeratePriceReport('APPROVED'));
  router.post('/api/v1/price-reports/:priceReportId/reject', requireModerator, optionalJsonBody, handleModeratePriceReport('REJECTED'));

  // ===========================================================================
  // 3. CONTRIBUTIONS (UC-10 & UC-11)
  // ===========================================================================
  router.get('/api/v1/contributions', requireAdmin, async (req, res) => {
    const { rows, counts } = await store.listContributions({
      status: req.query.status,
      contributionType: req.query.contribution_type,
      restaurantId: req.query.restaurant_id,
      scope: await adminQueueScope(req.query),
      limit: req.query.limit,
      offset: req.query.offset
    });
    return reply(res, 200, { success: true, data: await enrichContributions(rows), meta: { counts } });
  });

  router.post('/api/v1/contributions', requireUser, jsonBody, async (req, res) => {
    const type = String(req.body.contribution_type || req.body.contributionType || '').trim().toUpperCase();
    const rawPayload = req.body.payload ?? req.body.payloadObj;
    const cleanPayload = sanitizePayload(rawPayload);
    const err = validatePayload(type, type === 'OPERATIONAL_INFO_REPORT' ? rawPayload : cleanPayload);
    if (err) return fail(res, 400, err);

    const rawRestId = req.body.restaurant_id ?? req.body.restaurantId ?? null;
    let restaurantId = null;
    if (type === 'NEW_RESTAURANT') {
      if (rawRestId) return fail(res, 400, 'NEW_RESTAURANT phải để restaurant_id = NULL cho tới khi Admin duyệt.');
    } else {
      if (!UUID_RE.test(String(rawRestId || ''))) return fail(res, 400, 'Thiếu restaurant_id hợp lệ.');
      const target = await catalog.getRestaurant(String(rawRestId));
      if (!target || target.visibility_status !== 'PUBLISHED') {
        return fail(res, 400, 'Loại đóng góp này cần tham chiếu quán đang PUBLISHED.');
      }
      restaurantId = target.restaurant_id;
    }

    const created = await submitPending(store, 'contribution', {
      contribution_id: randomUUID(),
      submitted_by: res.locals.user.user_id,
      restaurant_id: restaurantId,
      contribution_type: type,
      payload: { schema_version: 1, ...cleanPayload },
      evidence_uri: evidenceLink(req.body.evidence_uri ?? req.body.evidenceUri),
      status: 'PENDING',
      submitted_at: new Date()
    });
    const [enriched] = await enrichContributions([created]);
    return reply(res, 201, { success: true, data: enriched });
  });
  router.all('/api/v1/contributions', methodNotAllowed('GET', 'POST'));

  router.get('/api/v1/owner/reports', requireUser, async (req, res) => {
    const status = req.query.status || 'PENDING';
    if (!['PENDING', 'APPROVED', 'REJECTED', 'ALL'].includes(status)) return fail(res, 400, 'Trạng thái phản hồi không hợp lệ.');
    const owners = await catalog.getRestaurantOwners(await store.moderationRestaurantIds());
    // CLOSED_REPORT có thể là loại duy nhất cho một quán đã có chủ.
    const scope = { include: [...owners].filter(([, owner]) => owner === res.locals.user.user_id).map(([id]) => id) };
    const { limit, offset } = req.query;
    const [prices, contributions] = await Promise.all([
      store.listPriceReports({ moderationStatus: status, scope, limit, offset }),
      store.listContributions({ status, scope, limit, offset })
    ]);
    const [priceRows, contributionRows] = await Promise.all([enrichPriceReports(prices.rows), enrichContributions(contributions.rows)]);
    return reply(res, 200, {
      success: true, data: {
        price_reports: priceRows,
        contributions: contributionRows.map((row) => ({ ...row, read_only: ADMIN_ONLY_TYPES.includes(row.contribution_type) })),
        price_counts: prices.counts, contribution_counts: contributions.counts
      }
    });
  });

  const handleModerateContribution = (forcedDecision = null) => async (req, res) => {
    const decision = String(forcedDecision || req.body.decision || 'APPROVED').trim().toUpperCase();
    if (!['APPROVED', 'REJECTED'].includes(decision)) return fail(res, 400, 'Quyết định phải là APPROVED hoặc REJECTED.');
    const edited = req.body.edited_data ?? req.body.editedData ?? {};
    const noteInput = String(req.body.review_note ?? req.body.reviewNote ?? '').trim();
    if (noteInput.length > 500) return fail(res, 400, 'Ghi chú duyệt tối đa 500 ký tự.');
    const reviewer = res.locals.reviewer;
    const reviewerId = reviewer.user_id;
    if (!edited || typeof edited !== 'object' || Array.isArray(edited)) return fail(res, 400, 'Dữ liệu chỉnh sửa phải là đối tượng JSON.');

    const result = await store.transaction(async (tx) => {
      const contrib = await tx.findContribution(req.params.contributionId, true);
      if (!contrib) throw { status: 404, publicMessage: 'Không tìm thấy đóng góp.' };
      await assertCanModerate(reviewer, contrib.contribution_type, contrib.restaurant_id);
      if (contrib.status !== 'PENDING') throw { status: 409, publicMessage: `Đóng góp đã được xử lý (${contrib.status}).` };

      const now = new Date();
      const nowIso = now.toISOString();
      const p = contrib.payload || {};
      let finalRestaurantId = contrib.restaurant_id;
      let catalogEffect = null;

      if (decision === 'APPROVED') {
        if (contrib.contribution_type === 'NEW_RESTAURANT') {
          const finalName = String(edited.name !== undefined ? edited.name : p.name || '').trim();
          const finalAddress = String(edited.address !== undefined ? edited.address : p.address || '').trim();
          if (!finalName || !finalAddress) throw { status: 400, publicMessage: 'Quán mới cần có tên quán và địa chỉ.' };

          const loc = resolveLocation(finalAddress, p, edited);
          if (!hasCoords(loc.latitude, loc.longitude)) {
            throw { status: 400, publicMessage: 'Hãy chọn địa chỉ Goong hoặc nhập đủ vĩ độ và kinh độ đã kiểm tra trước khi công khai.' };
          }
          const dishName = String(edited.dishName !== undefined ? edited.dishName : p.dishName || '').trim();
          const rawPrice = edited.dishPrice !== undefined ? edited.dishPrice : p.dishPrice;
          const dishPrice = rawPrice !== '' && rawPrice !== null && rawPrice !== undefined ? Number(rawPrice) : null;
          if (dishName && dishPrice !== null && (!Number.isInteger(dishPrice) || dishPrice < 0)) {
            throw { status: 400, publicMessage: 'dishPrice phải là số nguyên VNĐ >= 0.' };
          }

          catalogEffect = await catalog.createRestaurantFromContribution({
            name: finalName,
            description: p.note || 'Quán mới do cộng đồng đóng góp và đã được Admin xác minh.',
            phone: String(edited.phone ?? p.phone ?? '').trim() || null,
            openUntil: String(edited.openUntil ?? p.openUntil ?? '21:00').trim(),
            location: loc, dishName: dishName || null, dishPrice: dishName ? dishPrice : null,
            contributionId: contrib.contribution_id, evidenceUri: contrib.evidence_uri,
            adminUserId: reviewerId, occurredAt: nowIso
          });
          finalRestaurantId = catalogEffect.restaurant.restaurant_id;

          await tx.insertAuditEvent({
            audit_event_id: randomUUID(), actor_user_id: reviewerId,
            entity_type: 'RESTAURANT', entity_id: finalRestaurantId,
            action: 'CREATE_PUBLISHED_RESTAURANT_FROM_CONTRIBUTION',
            before_data: null,
            after_data: { name: finalName, location: catalogEffect.location, visibility_status: 'PUBLISHED', verified_at: nowIso, via_contribution_id: contrib.contribution_id },
            occurred_at: now
          });
        } else if (contrib.contribution_type === 'CLOSED_REPORT') {
          catalogEffect = await catalog.closeRestaurant({
            restaurantId: contrib.restaurant_id, contributionId: contrib.contribution_id, adminUserId: reviewerId, occurredAt: nowIso
          });
          await tx.insertAuditEvent({
            audit_event_id: randomUUID(), actor_user_id: reviewerId,
            entity_type: 'RESTAURANT', entity_id: contrib.restaurant_id,
            action: 'RESTAURANT_VISIBILITY_CLOSED',
            before_data: catalogEffect.before,
            after_data: { visibility_status: 'CLOSED', via_contribution_id: contrib.contribution_id },
            occurred_at: now
          });
        } else if (contrib.contribution_type === 'OPERATIONAL_INFO_REPORT') {
          let fields;
          try { fields = operationalPayload({ ...p, ...edited }); }
          catch (error) { throw { status: 400, publicMessage: error.message }; }
          catalogEffect = await catalog.applyOperationalReport(contrib.restaurant_id, fields, reviewer);
          await tx.insertAuditEvent({
            audit_event_id: randomUUID(), actor_user_id: reviewerId,
            entity_type: 'RESTAURANT', entity_id: contrib.restaurant_id, action: 'APPLY_OPERATIONAL_INFO_REPORT',
            before_data: catalogEffect.before, after_data: { ...catalogEffect.after, via_contribution_id: contrib.contribution_id },
            occurred_at: now
          });
        } else if (contrib.contribution_type === 'RESTAURANT_CORRECTION') {
          const existing = await catalog.getRestaurant(contrib.restaurant_id);
          if (!existing) throw { status: 404, publicMessage: 'Không tìm thấy quán ăn.' };
          const nextName = String(edited.name !== undefined ? edited.name : p.name || '').trim();
          const nextAddress = String(edited.address !== undefined ? edited.address : p.address || '').trim();
          const nextPhone = String(edited.phone !== undefined ? edited.phone : p.phone || '').trim();
          const locChanged = Boolean(nextAddress && (nextAddress !== existing.primaryLocation?.address_text || edited.location || p.location || edited.latitude !== undefined));
          const loc = locChanged ? resolveLocation(nextAddress, p, edited) : null;
          if (locChanged && !hasCoords(loc.latitude, loc.longitude)) {
            throw { status: 400, publicMessage: 'Cần xác nhận tọa độ hợp lệ khi đổi địa chỉ quán.' };
          }
          catalogEffect = await catalog.applyRestaurantCorrection({
            restaurantId: contrib.restaurant_id, name: nextName || undefined,
            description: p.note || undefined, phone: nextPhone || undefined,
            location: loc, locationChanged: locChanged, reviewer,
            contributionId: contrib.contribution_id, adminUserId: reviewerId, occurredAt: nowIso
          });
          await tx.insertAuditEvent({
            audit_event_id: randomUUID(), actor_user_id: reviewerId,
            entity_type: 'RESTAURANT', entity_id: contrib.restaurant_id,
            action: 'APPLY_RESTAURANT_CORRECTION',
            before_data: catalogEffect.before,
            after_data: { name: catalogEffect.restaurant.name, phone: catalogEffect.restaurant.phone, verified_at: catalogEffect.restaurant.verified_at, via_contribution_id: contrib.contribution_id },
            occurred_at: now
          });
        } else if (contrib.contribution_type === 'MENU_CORRECTION') {
          const dishName = String(edited.dishName !== undefined ? edited.dishName : p.dishName || '').trim();
          const dishDesc = String(edited.dishDescription !== undefined ? edited.dishDescription : p.dishDescription || p.note || '').trim();
          const rawPrice = edited.dishPrice !== undefined ? edited.dishPrice : p.dishPrice;
          const dishPrice = rawPrice !== '' && rawPrice !== null && rawPrice !== undefined ? Number(rawPrice) : null;
          if (dishPrice !== null && (!Number.isInteger(dishPrice) || dishPrice < 0)) {
            throw { status: 400, publicMessage: 'dishPrice phải là số nguyên VNĐ >= 0.' };
          }
          catalogEffect = await catalog.applyMenuCorrection({
            restaurantId: contrib.restaurant_id, lookupDishName: p.dishName || dishName,
            dishName, dishDescription: dishDesc, dishPrice,
            contributionId: contrib.contribution_id, evidenceUri: contrib.evidence_uri,
            adminUserId: reviewerId, occurredAt: nowIso, reviewer
          });
          if (catalogEffect.menuItem && catalogEffect.menuAction) {
            await tx.insertAuditEvent({
              audit_event_id: randomUUID(), actor_user_id: reviewerId,
              entity_type: 'MENU_ITEM', entity_id: catalogEffect.menuItem.menu_item_id,
              action: catalogEffect.menuAction,
              before_data: catalogEffect.beforeItem || null,
              after_data: { name: catalogEffect.menuItem.name, via_contribution_id: contrib.contribution_id },
              occurred_at: now
            });
          }
        }
      }

      const reviewNote = noteInput || (decision === 'APPROVED' ? 'Đã xác minh & cập nhật hiển thị' : 'Từ chối');
      const updated = await tx.updateContributionModeration(contrib.contribution_id, {
        status: decision, restaurantId: finalRestaurantId, reviewedBy: reviewerId, reviewNote, reviewedAt: now
      });
      await tx.insertAuditEvent({
        audit_event_id: randomUUID(), actor_user_id: reviewerId,
        entity_type: 'CONTRIBUTION', entity_id: contrib.contribution_id,
        action: `MODERATE_${contrib.contribution_type}_${decision}`,
        before_data: { status: 'PENDING' },
        after_data: {
          status: decision, restaurant_id: finalRestaurantId, reviewed_by: reviewerId,
          review_note: reviewNote, reviewed_at: nowIso,
          ...(Object.keys(edited).length ? { edited_data: edited } : {})
        },
        occurred_at: now
      });

      return { contribution: updated, catalogEffect };
    });

    const [enriched] = await enrichContributions([result.contribution]);
    return reply(res, 200, { success: true, data: { contribution: enriched, catalogEffect: result.catalogEffect } });
  };

  router.patch('/api/v1/contributions/:contributionId/moderation', requireModerator, optionalJsonBody, handleModerateContribution(null));
  router.post('/api/v1/contributions/:contributionId/approve', requireModerator, optionalJsonBody, handleModerateContribution('APPROVED'));
  router.post('/api/v1/contributions/:contributionId/reject', requireModerator, optionalJsonBody, handleModerateContribution('REJECTED'));

  // ===========================================================================
  // 4. AUDIT EVENTS (Append-only — BR-13)
  // ===========================================================================
  router.get('/api/v1/audit-events', requireAdmin, async (req, res) => {
    const rows = await store.listAuditEvents({
      entityType: req.query.entity_type,
      entityId: req.query.entity_id,
      actorUserId: req.query.actor_user_id,
      action: req.query.action,
      limit: req.query.limit,
      offset: req.query.offset
    });
    const userMap = await resolveUserNames(rows.map((r) => r.actor_user_id));
    const data = rows.map((ev) => ({
      ...ev,
      actor_name: ev.actor_user_id ? (userMap.get(ev.actor_user_id)?.display_name || 'Admin') : 'Hệ thống'
    }));
    return reply(res, 200, { success: true, data });
  });
  router.all('/api/v1/audit-events', methodNotAllowed('GET'));

  // Bắt lỗi nghiệp vụ (400, 404, 409, 503...) trước khi rơi xuống apiErrors của lib/http.js
  router.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.status && err.publicMessage) return fail(res, err.status, err.publicMessage);
    next(err);
  });

  return router;
}

if (require.main === module) {
  listenService(createFeedbackRouter(), Number(process.env.FEEDBACK_PORT) || 4005, 'Feedback & Review Service', usesMysql('feedback') ? pool : undefined);
}

module.exports = { createFeedbackRouter };
