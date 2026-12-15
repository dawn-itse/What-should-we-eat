const { randomUUID } = require('node:crypto');
const { ServiceError } = require('../errors');
const { ID_PATTERN, parseList } = require('../admin/adminValidation');
const { saveDocuments } = require('./documents');

const STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED']);
const ISO = (value) => value ? new Date(value).toISOString() : null;
const invalid = (message) => new ServiceError(400, 'INVALID_APPLICATION', message);
const missing = () => new ServiceError(404, 'APPLICATION_NOT_FOUND', 'Không tìm thấy đơn đăng ký.');

function view(row, restaurantName = row.restaurant_name) {
  return {
    application_id: row.application_id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: restaurantName,
    owner_display_name: row.owner_display_name,
    phone: row.phone,
    id_number_masked: row.id_number_masked,
    status: row.status,
    reject_reason: row.reject_reason ?? null,
    reviewed_by: row.reviewed_by ?? null,
    reviewed_at: ISO(row.reviewed_at),
    created_at: ISO(row.created_at)
  };
}

function createOwnerApplications({ repository, uploadDir }) {
  return {
    async submit(userId, { fields, files }) {
      const restaurantId = fields.restaurant_id ?? '';
      const name = fields.owner_display_name?.trim() ?? '';
      const phone = fields.phone?.trim() ?? '';
      const idNumber = fields.id_number?.trim() ?? '';
      if (!ID_PATTERN.test(restaurantId)) throw invalid('Vui lòng chọn quán.');
      if (!name || name.length > 200 || /[\x00-\x1f\x7f]/.test(name)) throw invalid('Tên hiển thị phải từ 1 đến 200 ký tự.');
      if (!/^[+\d][\d(). -]{5,29}$/.test(phone) || phone.replace(/\D/g, '').length < 6) {
        throw invalid('Số điện thoại không hợp lệ.');
      }
      if (!/^\d{12}$/.test(idNumber)) throw invalid('Số CCCD phải gồm 12 chữ số.');
      const row = {
        application_id: randomUUID(),
        user_id: userId,
        restaurant_id: restaurantId,
        owner_display_name: name,
        phone,
        id_number_masked: '****' + idNumber.slice(-4),
        license_file: files.license.name,
        id_file: files.id.name,
        status: 'PENDING',
        created_at: new Date()
      };
      const removeFiles = await saveDocuments(uploadDir, files);
      let prepared;
      try {
        return await repository.transaction(async (tx) => {
          const restaurant = await tx.getRestaurant(restaurantId, { lock: true });
          if (!restaurant || restaurant.visibility_status !== 'PUBLISHED') throw invalid('Chỉ có thể đăng ký quán đang công khai.');
          if (restaurant.owner_user_id) throw new ServiceError(409, 'RESTAURANT_HAS_OWNER', 'Quán này đã có chủ.');
          await tx.insertOwnerApplication(row);
          prepared = view(row, restaurant.name);
          return prepared;
        });
      } catch (error) {
        if (prepared) {
          // Có thể mất kết nối sau khi MySQL đã commit. Chỉ xóa ảnh khi xác định đơn chưa được lưu.
          const persisted = await repository.transaction((tx) => tx.getOwnerApplication(row.application_id)).catch(() => undefined);
          if (persisted) return view(persisted, prepared.restaurant_name);
          if (persisted === null) await removeFiles();
        } else {
          await removeFiles();
        }
        if (error.code === 'ER_DUP_ENTRY') {
          throw new ServiceError(409, 'PENDING_APPLICATION_EXISTS', 'Bạn hoặc quán này đã có đơn đang chờ duyệt.');
        }
        throw error;
      }
    },

    async list(query, userId) {
      const status = query.get('status') || null;
      if (status && !STATUSES.has(status)) throw invalid('Trạng thái đơn không hợp lệ.');
      const page = new URLSearchParams(query);
      page.delete('status');
      const { limit, offset } = parseList(page);
      const rows = await repository.transaction((tx) => tx.listOwnerApplications({ status, userId, limit: limit + 1, offset }));
      return { applications: rows.slice(0, limit).map((row) => view(row)), next_offset: rows.length > limit ? offset + limit : null };
    },

    async review(id, decision, raw, adminId) {
      const body = raw === undefined ? {} : raw;
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).some((key) => key !== 'reject_reason')) throw invalid('Nội dung duyệt đơn không hợp lệ.');
      const reason = typeof body.reject_reason === 'string' ? body.reject_reason.trim() : '';
      if (decision === 'REJECTED' && (!reason || reason.length > 500 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(reason))) {
        throw invalid('Lý do từ chối phải từ 1 đến 500 ký tự.');
      }
      return repository.transaction(async (tx) => {
        const existing = await tx.getOwnerApplication(id);
        if (!existing) throw missing();
        // Cùng thứ tự khóa với lúc nộp đơn: quán trước, đơn sau.
        const restaurant = await tx.getRestaurant(existing.restaurant_id, { lock: true });
        const application = await tx.getOwnerApplication(id, { lock: true });
        if (application.status === decision) return view(application, restaurant.name);
        if (application.status !== 'PENDING') throw new ServiceError(409, 'APPLICATION_REVIEWED', 'Đơn này đã được xử lý.');
        const reviewedAt = new Date();
        if (decision === 'APPROVED') {
          if (restaurant.owner_user_id) throw new ServiceError(409, 'RESTAURANT_HAS_OWNER', 'Quán này đã có chủ.');
          if (restaurant.visibility_status !== 'PUBLISHED') {
            throw new ServiceError(409, 'RESTAURANT_NOT_PUBLIC', 'Cần công khai quán trước khi duyệt đơn.');
          }
          await tx.updateRestaurant(restaurant.restaurant_id, {
            owner_user_id: application.user_id, owner_display_name: application.owner_display_name, updated_at: reviewedAt
          });
        }
        const fields = {
          status: decision, reject_reason: decision === 'REJECTED' ? reason : null,
          reviewed_by: adminId, reviewed_at: reviewedAt
        };
        await tx.reviewOwnerApplication(id, fields);
        return view({ ...application, ...fields }, restaurant.name);
      });
    },

    async file(id, kind, actor) {
      if (kind !== 'license' && kind !== 'id') throw new ServiceError(404, 'DOCUMENT_NOT_FOUND', 'Không tìm thấy ảnh giấy tờ.');
      const row = await repository.transaction((tx) => tx.getOwnerApplication(id));
      if (!row) throw missing();
      if (actor.role !== 'ADMIN' && row.user_id !== actor.user_id) {
        throw new ServiceError(403, 'FORBIDDEN', 'Bạn không có quyền xem giấy tờ của đơn này.');
      }
      return kind === 'license' ? row.license_file : row.id_file;
    }
  };
}

module.exports = { createOwnerApplications };
