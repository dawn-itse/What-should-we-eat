const { usesMysql } = require('../../../database/pool');
const { ADMIN_ONLY_TYPES } = require('./moderation');

function withinQueue(row, scope) {
  if (!scope) return true;
  if (scope.include) return row.contribution_type !== 'NEW_RESTAURANT' && scope.include.includes(row.restaurant_id);
  return ADMIN_ONLY_TYPES.includes(row.contribution_type) || !scope.exclude.includes(row.restaurant_id);
}

function queueSql(scope, contribution) {
  if (!scope) return { clauses: [], values: [] };
  if (scope.include) return scope.include.length
    ? { clauses: ['restaurant_id IN (?)', ...(contribution ? ["contribution_type <> 'NEW_RESTAURANT'"] : [])], values: [scope.include] }
    : { clauses: ['1 = 0'], values: [] };
  if (!scope.exclude.length) return { clauses: [], values: [] };
  return contribution
    ? { clauses: ['(contribution_type IN (?) OR restaurant_id IS NULL OR restaurant_id NOT IN (?))'], values: [ADMIN_ONLY_TYPES, scope.exclude] }
    : { clauses: ['restaurant_id NOT IN (?)'], values: [scope.exclude] };
}
function toIso(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const str = String(value).trim();
  return str.endsWith('Z') ? str : new Date(`${str.replace(' ', 'T')}Z`).toISOString();
}

function parseJson(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return null; }
}

function normalizeReview(row) {
  return row && {
    review_id: row.review_id,
    restaurant_id: row.restaurant_id,
    author_user_id: row.author_user_id,
    rating: Number(row.rating),
    body: row.body,
    status: row.status,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at)
  };
}

function normalizePriceReport(row) {
  return row && {
    price_report_id: row.price_report_id,
    restaurant_id: row.restaurant_id,
    menu_item_id: row.menu_item_id,
    price_assertion_id: row.price_assertion_id || null,
    submitted_by: row.submitted_by,
    report_type: row.report_type,
    observed_price: row.observed_price !== null && row.observed_price !== undefined ? Number(row.observed_price) : null,
    comment: row.comment ?? null,
    evidence_uri: row.evidence_uri ?? null,
    moderation_status: row.moderation_status,
    reviewed_by: row.reviewed_by ?? null,
    review_note: row.review_note ?? null,
    submitted_at: toIso(row.submitted_at),
    reviewed_at: toIso(row.reviewed_at)
  };
}

function normalizeContribution(row) {
  return row && {
    contribution_id: row.contribution_id,
    submitted_by: row.submitted_by,
    restaurant_id: row.restaurant_id ?? null,
    contribution_type: row.contribution_type,
    payload: parseJson(row.payload) || {},
    evidence_uri: row.evidence_uri ?? null,
    status: row.status,
    reviewed_by: row.reviewed_by ?? null,
    review_note: row.review_note ?? null,
    submitted_at: toIso(row.submitted_at),
    reviewed_at: toIso(row.reviewed_at)
  };
}

function normalizeAuditEvent(row) {
  return row && {
    audit_event_id: row.audit_event_id,
    actor_user_id: row.actor_user_id ?? null,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    action: row.action,
    before_data: parseJson(row.before_data),
    after_data: parseJson(row.after_data),
    occurred_at: toIso(row.occurred_at)
  };
}

function createMemorySeed() {
  return {
    users: new Map([
      ['00000000-0000-4000-8000-000000000001', { user_id: '00000000-0000-4000-8000-000000000001', display_name: 'Admin Kiểm Duyệt', role: 'ADMIN', account_status: 'ACTIVE' }],
      ['00000000-0000-4000-8000-000000000002', { user_id: '00000000-0000-4000-8000-000000000002', display_name: 'Minh Quân', role: 'USER', account_status: 'ACTIVE' }],
      ['00000000-0000-4000-8000-000000000003', { user_id: '00000000-0000-4000-8000-000000000003', display_name: 'Minh Hoàng', role: 'USER', account_status: 'ACTIVE' }],
      ['00000000-0000-4000-8000-000000000004', { user_id: '00000000-0000-4000-8000-000000000004', display_name: 'Tuấn Anh', role: 'USER', account_status: 'ACTIVE' }],
      ['00000000-0000-4000-8000-000000000005', { user_id: '00000000-0000-4000-8000-000000000005', display_name: 'Thu Hà', role: 'USER', account_status: 'ACTIVE' }],
      ['00000000-0000-4000-8000-000000000006', { user_id: '00000000-0000-4000-8000-000000000006', display_name: 'Hải Yến', role: 'USER', account_status: 'ACTIVE' }],
      ['00000000-0000-4000-8000-000000000007', { user_id: '00000000-0000-4000-8000-000000000007', display_name: 'Đức Anh', role: 'USER', account_status: 'ACTIVE' }],
      ['00000000-0000-4000-8000-000000000008', { user_id: '00000000-0000-4000-8000-000000000008', display_name: 'Ngọc Linh', role: 'USER', account_status: 'ACTIVE' }]
    ]),
    reviews: [
      ['60000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 5, 'Ông chủ thái thịt dày, nước dùng cực ngon, thái độ thân thiện với khách hàng, không gian quán rộng rãi, chỗ để xe thoải mái.', '2024-01-15T07:35:00.000Z'],
      ['60000000-0000-4000-8000-000000000021', '20000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000004', 5, 'Phở bò nước trong, vị thanh, cơm rang dưa bò hạt săn giòn. Giờ sáng phục vụ rất nhanh không phải đợi lâu.', '2024-03-05T07:15:00.000Z'],
      ['60000000-0000-4000-8000-000000000031', '20000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000005', 5, 'Giá bình dân chỉ từ 35k bát phở bò đập tỏi thơm lừng chuẩn vị Nam Định, thịt bò mềm ngọt.', '2024-02-12T07:10:00.000Z'],
      ['60000000-0000-4000-8000-000000000041', '20000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000006', 5, 'Riêu cua đồng xịn thơm ngậy, đậu rán giòn chấm mắm tôm cực cuốn. Gọi thêm cốc trà đào 10k nữa là tròn bữa sáng!', '2024-04-02T07:05:00.000Z'],
      ['60000000-0000-4000-8000-000000000051', '20000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000007', 5, 'Pate gan tự làm béo ngậy không bị khô, bánh mì nướng giòn rụm. Combo bánh mì pate + cà phê sữa đá chỉ 35k quá hời.', '2024-04-06T07:05:00.000Z'],
      ['60000000-0000-4000-8000-000000000061', '20000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-000000000008', 5, 'Thịt bò xào lăn thơm mùi tỏi gừng, nhiều hành lá, nước dùng béo ngậy hợp ngày mát trời.', '2024-02-20T07:10:00.000Z']
    ].map(([review_id, restaurant_id, author_user_id, rating, body, created_at]) => ({
      review_id, restaurant_id, author_user_id, rating, body, status: 'PUBLISHED', created_at, updated_at: created_at
    })),
    priceReports: structuredClone(require('../db/seed.json').priceReports),
    contributions: [
      {
        contribution_id: '80000000-0000-4000-8000-000000000001',
        submitted_by: '00000000-0000-4000-8000-000000000002',
        restaurant_id: null,
        contribution_type: 'NEW_RESTAURANT',
        payload: {
          schema_version: 1,
          name: 'Xôi Xéo Cô Mai - Vũ Trọng Phụng',
          address: '15 Vũ Trọng Phụng, Thanh Xuân',
          latitude: 20.9988,
          longitude: 105.8091,
          dishName: 'Xôi xéo chả mỡ',
          dishPrice: 25000,
          note: 'Quán mở bán từ 6h sáng tới 10h30'
        },
        evidence_uri: 'https://img.angiday.vn/evidence/xoixeo-comai.jpg',
        status: 'PENDING',
        reviewed_by: null,
        review_note: null,
        submitted_at: '2024-04-15T06:30:00.000Z',
        reviewed_at: null
      }
    ],
    auditEvents: [
      {
        audit_event_id: '90000000-0000-4000-8000-000000000001',
        actor_user_id: '00000000-0000-4000-8000-000000000001',
        entity_type: 'PRICE_ASSERTION',
        entity_id: '40000000-0000-4000-8000-000000000001',
        action: 'ADMIN_UPDATE_PRICE',
        before_data: { price_assertion_id: '40000000-0000-4000-8000-000000000000', is_current: false, min_price: 40000 },
        after_data: { price_assertion_id: '40000000-0000-4000-8000-000000000001', is_current: true, min_price: 45000, max_price: 45000, currency: 'VND' },
        occurred_at: '2024-01-16T09:00:00.000Z'
      }
    ]
  };
}

function createMemoryFeedbackStore() {
  const mem = createMemorySeed();
  let lockChain = Promise.resolve();

  const ops = {
    async moderationRestaurantIds() {
      return [...new Set([...mem.priceReports, ...mem.contributions]
        .map((row) => row.restaurant_id).filter(Boolean))];
    },
    async hasPendingReport(kind, userId, restaurantId, type) {
      if (kind === 'price') return mem.priceReports.some((row) => row.submitted_by === userId &&
        row.restaurant_id === restaurantId && row.report_type === type && row.moderation_status === 'PENDING');
      return mem.contributions.some((row) => row.submitted_by === userId &&
        row.restaurant_id === restaurantId && row.contribution_type === type && row.status === 'PENDING');
    },
    async findDemoUsers(userIds) {
      const out = new Map();
      for (const id of userIds || []) {
        if (mem.users.has(id)) out.set(id, mem.users.get(id));
      }
      return out;
    },
    async listReviews({ restaurantId, restaurantIds, status, authorUserId, limit = 100, offset = 0 } = {}) {
      const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
      const safeOffset = Math.max(0, Number(offset) || 0);
      const idSet = restaurantIds?.length ? new Set(restaurantIds) : null;
      return mem.reviews
        .filter((r) => (!restaurantId || r.restaurant_id === restaurantId) &&
          (!idSet || idSet.has(r.restaurant_id)) &&
          (!status || status === 'ALL' || r.status === status) &&
          (!authorUserId || r.author_user_id === authorUserId))
        .slice()
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(safeOffset, safeOffset + safeLimit)
        .map(normalizeReview);
    },
    async findReview(reviewId) {
      return normalizeReview(mem.reviews.find((r) => r.review_id === reviewId) || null);
    },
    async insertReview(review) {
      if (mem.reviews.some((r) => r.restaurant_id === review.restaurant_id && r.author_user_id === review.author_user_id)) {
        return null;
      }
      const row = normalizeReview(review);
      mem.reviews.unshift(row);
      return { ...row };
    },
    async updateReviewStatus(reviewId, status, updatedAt) {
      const row = mem.reviews.find((r) => r.review_id === reviewId);
      if (!row) return null;
      row.status = status;
      row.updated_at = toIso(updatedAt);
      return normalizeReview(row);
    },
    async listPriceReports({ moderationStatus, reportType, menuItemId, submittedBy, scope, limit = 100, offset = 0 } = {}) {
      const assigned = mem.priceReports.filter((row) => withinQueue(row, scope));
      const counts = { ALL: assigned.length, PENDING: 0, APPROVED: 0, REJECTED: 0 };
      for (const r of assigned) counts[r.moderation_status] = (counts[r.moderation_status] || 0) + 1;
      const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
      const safeOffset = Math.max(0, Number(offset) || 0);
      const rows = assigned
        .filter((r) => (!moderationStatus || moderationStatus === 'ALL' || r.moderation_status === moderationStatus) &&
          (!reportType || r.report_type === reportType) &&
          (!menuItemId || r.menu_item_id === menuItemId) &&
          (!submittedBy || r.submitted_by === submittedBy))
        .slice()
        .sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at) || a.price_report_id.localeCompare(b.price_report_id))
        .slice(safeOffset, safeOffset + safeLimit)
        .map(normalizePriceReport);
      return { rows, counts };
    },
    async findPriceReport(priceReportId) {
      return normalizePriceReport(mem.priceReports.find((r) => r.price_report_id === priceReportId) || null);
    },
    async insertPriceReport(report) {
      const row = normalizePriceReport({ ...report, reviewed_by: null, review_note: null, reviewed_at: null });
      mem.priceReports.unshift(row);
      return { ...row };
    },
    async updatePriceReportModeration(priceReportId, { moderationStatus, reviewedBy, reviewNote, reviewedAt }) {
      const row = mem.priceReports.find((r) => r.price_report_id === priceReportId);
      if (!row) return null;
      row.moderation_status = moderationStatus;
      row.reviewed_by = reviewedBy;
      row.review_note = reviewNote ?? null;
      row.reviewed_at = toIso(reviewedAt);
      return normalizePriceReport(row);
    },
    async listContributions({ status, contributionType, restaurantId, submittedBy, scope, limit = 100, offset = 0 } = {}) {
      const assigned = mem.contributions.filter((row) => withinQueue(row, scope));
      const counts = { ALL: assigned.length, PENDING: 0, APPROVED: 0, REJECTED: 0 };
      for (const c of assigned) counts[c.status] = (counts[c.status] || 0) + 1;
      const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
      const safeOffset = Math.max(0, Number(offset) || 0);
      const rows = assigned
        .filter((c) => (!status || status === 'ALL' || c.status === status) &&
          (!contributionType || c.contribution_type === contributionType) &&
          (!restaurantId || c.restaurant_id === restaurantId) &&
          (!submittedBy || c.submitted_by === submittedBy))
        .slice()
        .sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at) || a.contribution_id.localeCompare(b.contribution_id))
        .slice(safeOffset, safeOffset + safeLimit)
        .map(normalizeContribution);
      return { rows, counts };
    },
    async findContribution(contributionId) {
      return normalizeContribution(mem.contributions.find((c) => c.contribution_id === contributionId) || null);
    },
    async insertContribution(contrib) {
      const row = normalizeContribution({ ...contrib, reviewed_by: null, review_note: null, reviewed_at: null });
      mem.contributions.unshift(row);
      return { ...row };
    },
    async updateContributionModeration(contributionId, { status, restaurantId, reviewedBy, reviewNote, reviewedAt }) {
      const row = mem.contributions.find((c) => c.contribution_id === contributionId);
      if (!row) return null;
      row.status = status;
      row.restaurant_id = restaurantId ?? null;
      row.reviewed_by = reviewedBy;
      row.review_note = reviewNote ?? null;
      row.reviewed_at = toIso(reviewedAt);
      return normalizeContribution(row);
    },
    async insertAuditEvent(ev) {
      const row = normalizeAuditEvent(ev);
      mem.auditEvents.unshift(row);
      return { ...row };
    },
    async listAuditEvents({ entityType, entityId, actorUserId, action, limit = 100, offset = 0 } = {}) {
      const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
      const safeOffset = Math.max(0, Number(offset) || 0);
      return mem.auditEvents
        .filter((e) => (!entityType || e.entity_type === entityType) &&
          (!entityId || e.entity_id === entityId) &&
          (!actorUserId || e.actor_user_id === actorUserId) &&
          (!action || e.action === action))
        .slice()
        .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))
        .slice(safeOffset, safeOffset + safeLimit)
        .map(normalizeAuditEvent);
    }
  };

  return {
    ...ops,
    async transaction(write) {
      const run = lockChain.then(async () => {
        const backup = structuredClone({ priceReports: mem.priceReports, contributions: mem.contributions, auditEvents: mem.auditEvents });
        try { return await write(ops); }
        catch (error) { Object.assign(mem, backup); throw error; }
      });
      lockChain = run.catch(() => {});
      return run;
    }
  };
}

function statements(db) {
  return {
    async moderationRestaurantIds() {
      const [rows] = await db.query(
        `SELECT restaurant_id FROM price_report UNION
         SELECT restaurant_id FROM contribution WHERE restaurant_id IS NOT NULL`
      );
      return rows.map((row) => row.restaurant_id);
    },
    async hasPendingReport(kind, userId, restaurantId, type) {
      const price = kind === 'price';
      const [rows] = await db.execute(
        price
          ? "SELECT 1 FROM price_report WHERE submitted_by = ? AND restaurant_id = ? AND report_type = ? AND moderation_status = 'PENDING' LIMIT 1"
          : "SELECT 1 FROM contribution WHERE submitted_by = ? AND restaurant_id <=> ? AND contribution_type = ? AND status = 'PENDING' LIMIT 1",
        [userId, restaurantId, type]
      );
      return rows.length > 0;
    },
    async listReviews({ restaurantId, restaurantIds, status, authorUserId, limit = 100, offset = 0 } = {}) {
      const where = [];
      const params = [];
      if (restaurantId) {
        where.push('restaurant_id = ?');
        params.push(restaurantId);
      } else if (restaurantIds?.length) {
        where.push(`restaurant_id IN (${restaurantIds.map(() => '?').join(', ')})`);
        params.push(...restaurantIds);
      }
      if (status && status !== 'ALL') {
        where.push('status = ?');
        params.push(status);
      }
      if (authorUserId) {
        where.push('author_user_id = ?');
        params.push(authorUserId);
      }
      const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
      const safeOffset = Math.max(0, Number(offset) || 0);

      const [rows] = await db.query(
        `SELECT * FROM review ${sqlWhere} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        [...params, safeLimit, safeOffset]
      );
      return rows.map(normalizeReview);
    },

    async findReview(reviewId, lock = false) {
      const [rows] = await db.execute(
        'SELECT * FROM review WHERE review_id = ?' + (lock ? ' FOR UPDATE' : ''),
        [reviewId]
      );
      return normalizeReview(rows[0]);
    },

    async insertReview(review) {
      try {
        await db.execute(
          `INSERT INTO review (review_id, restaurant_id, author_user_id, rating, body, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            review.review_id, review.restaurant_id, review.author_user_id,
            review.rating, review.body, review.status, review.created_at, review.updated_at
          ]
        );
        return this.findReview(review.review_id);
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return null;
        throw error;
      }
    },

    async updateReviewStatus(reviewId, status, updatedAt) {
      await db.execute('UPDATE review SET status = ?, updated_at = ? WHERE review_id = ?', [status, updatedAt, reviewId]);
      return this.findReview(reviewId);
    },

    async listPriceReports({ moderationStatus, reportType, menuItemId, submittedBy, scope, limit = 100, offset = 0 } = {}) {
      const { clauses, values } = queueSql(scope, false);
      const where = [...clauses];
      const params = [...values];
      if (moderationStatus && moderationStatus !== 'ALL') {
        where.push('moderation_status = ?');
        params.push(moderationStatus);
      }
      if (reportType) {
        where.push('report_type = ?');
        params.push(reportType);
      }
      if (menuItemId) {
        where.push('menu_item_id = ?');
        params.push(menuItemId);
      }
      if (submittedBy) {
        where.push('submitted_by = ?');
        params.push(submittedBy);
      }
      const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
      const safeOffset = Math.max(0, Number(offset) || 0);

      const scopeWhere = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const [statusRows] = await db.query(
        `SELECT moderation_status, COUNT(*) AS cnt FROM price_report ${scopeWhere} GROUP BY moderation_status`, values
      );
      const counts = { ALL: 0, PENDING: 0, APPROVED: 0, REJECTED: 0 };
      for (const r of statusRows) {
        counts[r.moderation_status] = Number(r.cnt);
        counts.ALL += Number(r.cnt);
      }

      const [rows] = await db.query(
        `SELECT * FROM price_report ${sqlWhere} ORDER BY submitted_at DESC, price_report_id LIMIT ? OFFSET ?`,
        [...params, safeLimit, safeOffset]
      );
      return { rows: rows.map(normalizePriceReport), counts };
    },

    async findPriceReport(priceReportId, lock = false) {
      const [rows] = await db.execute(
        'SELECT * FROM price_report WHERE price_report_id = ?' + (lock ? ' FOR UPDATE' : ''),
        [priceReportId]
      );
      return normalizePriceReport(rows[0]);
    },

    async insertPriceReport(report) {
      await db.execute(
        `INSERT INTO price_report (
          price_report_id, restaurant_id, menu_item_id, price_assertion_id, submitted_by, report_type,
          observed_price, comment, evidence_uri, moderation_status, reviewed_by, review_note, submitted_at, reviewed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          report.price_report_id, report.restaurant_id, report.menu_item_id, report.price_assertion_id ?? null,
          report.submitted_by, report.report_type, report.observed_price ?? null,
          report.comment ?? null, report.evidence_uri ?? null, report.moderation_status,
          null, null, report.submitted_at, null
        ]
      );
      return this.findPriceReport(report.price_report_id);
    },

    async updatePriceReportModeration(priceReportId, { moderationStatus, reviewedBy, reviewNote, reviewedAt }) {
      await db.execute(
        `UPDATE price_report
         SET moderation_status = ?, reviewed_by = ?, review_note = ?, reviewed_at = ?
         WHERE price_report_id = ?`,
        [moderationStatus, reviewedBy, reviewNote ?? null, reviewedAt, priceReportId]
      );
      return this.findPriceReport(priceReportId);
    },

    async listContributions({ status, contributionType, restaurantId, submittedBy, scope, limit = 100, offset = 0 } = {}) {
      const { clauses, values } = queueSql(scope, true);
      const where = [...clauses];
      const params = [...values];
      if (status && status !== 'ALL') {
        where.push('status = ?');
        params.push(status);
      }
      if (contributionType) {
        where.push('contribution_type = ?');
        params.push(contributionType);
      }
      if (restaurantId) {
        where.push('restaurant_id = ?');
        params.push(restaurantId);
      }
      if (submittedBy) {
        where.push('submitted_by = ?');
        params.push(submittedBy);
      }
      const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
      const safeOffset = Math.max(0, Number(offset) || 0);

      const scopeWhere = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const [statusRows] = await db.query(
        `SELECT status, COUNT(*) AS cnt FROM contribution ${scopeWhere} GROUP BY status`, values
      );
      const counts = { ALL: 0, PENDING: 0, APPROVED: 0, REJECTED: 0 };
      for (const r of statusRows) {
        counts[r.status] = Number(r.cnt);
        counts.ALL += Number(r.cnt);
      }

      const [rows] = await db.query(
        `SELECT * FROM contribution ${sqlWhere} ORDER BY submitted_at DESC, contribution_id LIMIT ? OFFSET ?`,
        [...params, safeLimit, safeOffset]
      );
      return { rows: rows.map(normalizeContribution), counts };
    },

    async findContribution(contributionId, lock = false) {
      const [rows] = await db.execute(
        'SELECT * FROM contribution WHERE contribution_id = ?' + (lock ? ' FOR UPDATE' : ''),
        [contributionId]
      );
      return normalizeContribution(rows[0]);
    },

    async insertContribution(contrib) {
      await db.execute(
        `INSERT INTO contribution (
          contribution_id, submitted_by, restaurant_id, contribution_type, payload,
          evidence_uri, status, reviewed_by, review_note, submitted_at, reviewed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          contrib.contribution_id, contrib.submitted_by, contrib.restaurant_id ?? null,
          contrib.contribution_type, JSON.stringify(contrib.payload), contrib.evidence_uri ?? null,
          contrib.status, null, null, contrib.submitted_at, null
        ]
      );
      return this.findContribution(contrib.contribution_id);
    },

    // Không ghi đè cột payload gốc (bất biến theo ERD.md mục 4)
    async updateContributionModeration(contributionId, { status, restaurantId, reviewedBy, reviewNote, reviewedAt }) {
      await db.execute(
        `UPDATE contribution
         SET status = ?, restaurant_id = ?, reviewed_by = ?, review_note = ?, reviewed_at = ?
         WHERE contribution_id = ?`,
        [status, restaurantId ?? null, reviewedBy, reviewNote ?? null, reviewedAt, contributionId]
      );
      return this.findContribution(contributionId);
    },

    // AUDIT_EVENT append-only: chỉ có INSERT và SELECT
    async insertAuditEvent(ev) {
      await db.execute(
        `INSERT INTO audit_event (
          audit_event_id, actor_user_id, entity_type, entity_id, action, before_data, after_data, occurred_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ev.audit_event_id, ev.actor_user_id ?? null, ev.entity_type, ev.entity_id, ev.action,
          ev.before_data !== null && ev.before_data !== undefined ? JSON.stringify(ev.before_data) : null,
          ev.after_data !== null && ev.after_data !== undefined ? JSON.stringify(ev.after_data) : null,
          ev.occurred_at
        ]
      );
      const [rows] = await db.execute('SELECT * FROM audit_event WHERE audit_event_id = ?', [ev.audit_event_id]);
      return normalizeAuditEvent(rows[0]);
    },

    async listAuditEvents({ entityType, entityId, actorUserId, action, limit = 100, offset = 0 } = {}) {
      const where = [];
      const params = [];
      if (entityType) { where.push('entity_type = ?'); params.push(entityType); }
      if (entityId) { where.push('entity_id = ?'); params.push(entityId); }
      if (actorUserId) { where.push('actor_user_id = ?'); params.push(actorUserId); }
      if (action) { where.push('action = ?'); params.push(action); }

      const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
      const safeOffset = Math.max(0, Number(offset) || 0);

      const [rows] = await db.query(
        `SELECT * FROM audit_event ${sqlWhere} ORDER BY occurred_at DESC LIMIT ? OFFSET ?`,
        [...params, safeLimit, safeOffset]
      );
      return rows.map(normalizeAuditEvent);
    }
  };
}

function openFeedbackStore(pool) {
  const mysqlStore = {
    ...statements(pool),
    async transaction(write, { lockKey } = {}) {
      const connection = await pool.getConnection();
      let acquired = false;
      let reusable = true;
      try {
        if (lockKey) {
          const [[row]] = await connection.execute('SELECT GET_LOCK(?, 4) AS acquired', [lockKey]);
          acquired = row.acquired === 1;
          if (!acquired) throw { status: 503, publicMessage: 'Đang xử lý phản hồi này. Vui lòng thử lại.' };
        }
        await connection.beginTransaction();
        const result = await write(statements(connection));
        await connection.commit();
        return result;
      } catch (error) {
        await connection.rollback().catch(() => { reusable = false; });
        throw error;
      } finally {
        if (acquired && reusable) {
          try { await connection.execute('SELECT RELEASE_LOCK(?)', [lockKey]); }
          catch { reusable = false; }
        }
        if (reusable) connection.release();
        else connection.destroy();
      }
    }
  };

  let memoryStore = null;
  const active = () => {
    if (usesMysql('feedback')) return mysqlStore;
    if (!memoryStore) {
      memoryStore = createMemoryFeedbackStore();
      console.log('[feedback-review] Chưa bật MySQL: dùng kho in-memory với dữ liệu mẫu.');
    }
    return memoryStore;
  };

  return new Proxy(mysqlStore, {
    get(_target, prop) {
      const store = active();
      const val = store[prop];
      return typeof val === 'function' ? val.bind(store) : val;
    }
  });
}

module.exports = { openFeedbackStore, createMemoryFeedbackStore };
