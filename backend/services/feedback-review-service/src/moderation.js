const { createHash } = require('node:crypto');
const { parseRestaurantHours } = require('../../../lib/restaurant-hours');

const ADMIN_ONLY_TYPES = ['NEW_RESTAURANT', 'CLOSED_REPORT'];
const pendingConflict = () => ({
  status: 409, publicMessage: 'Bạn đã gửi một phản hồi cùng loại đang chờ xử lý cho quán này.'
});

function canModerate(actor, type, ownerId) {
  return actor.role === 'ADMIN' || (!ADMIN_ONLY_TYPES.includes(type) && actor.role === 'USER' && actor.user_id === ownerId);
}

async function submitPending(store, kind, row) {
  const price = kind === 'price';
  const type = price ? row.report_type : row.contribution_type;
  const lockKey = createHash('sha256').update(JSON.stringify(['angiday-feedback', kind, row.submitted_by, row.restaurant_id, type])).digest('hex');
  return store.transaction(async (tx) => {
    if (await tx.hasPendingReport(kind, row.submitted_by, row.restaurant_id, type)) throw pendingConflict();
    return price ? tx.insertPriceReport(row) : tx.insertContribution(row);
  }, { lockKey });
}

function operationalPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      Object.keys(payload).some((key) => !['hours', 'parking', 'note', 'schema_version'].includes(key))) {
    throw new Error('Báo cáo vận hành chỉ nhận giờ mở cửa, chỗ đỗ xe và ghi chú.');
  }
  const fields = {};
  if (Object.hasOwn(payload, 'hours')) fields.hours = parseRestaurantHours(payload.hours);
  if (Object.hasOwn(payload, 'parking')) {
    if (typeof payload.parking !== 'boolean') throw new Error('Chỗ đỗ xe phải là có hoặc không có.');
    fields.has_parking = payload.parking;
  }
  if (!Object.keys(fields).length) throw new Error('Cần đề xuất giờ mở cửa hoặc chỗ đỗ xe.');
  return fields;
}

module.exports = { ADMIN_ONLY_TYPES, canModerate, submitPending, operationalPayload };
