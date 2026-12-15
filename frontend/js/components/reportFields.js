import { escapeHtml } from './renderers.js';

export const contributionLabels = {
  NEW_RESTAURANT: 'Thêm quán mới',
  RESTAURANT_CORRECTION: 'Sai thông tin quán',
  MENU_CORRECTION: 'Menu của quán',
  OPERATIONAL_INFO_REPORT: 'Giờ mở cửa / chỗ đỗ xe',
  CLOSED_REPORT: 'Báo quán đã đóng cửa'
};

export function renderEvidenceLink(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return '';
  return `<a href="${escapeHtml(value)}" target="_blank" rel="noopener noreferrer">Xem minh chứng</a>`;
}

export function renderOperationalProposal(payload) {
  const hours = Array.isArray(payload.hours) ? payload.hours : null;
  const labels = ['Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy', 'Chủ nhật'];
  return `
    ${typeof payload.parking === 'boolean' ? `<p>Chỗ đỗ xe đề xuất · ${payload.parking ? 'Có' : 'Không có'}</p>` : ''}
    ${hours ? `<details><summary>Lịch mở cửa được đề xuất</summary>
      ${hours.length ? `<ul>${hours.map((slot) => `<li>${labels[slot.weekday - 1]} · ${escapeHtml(slot.open_time)}–${escapeHtml(slot.close_time)}</li>`).join('')}</ul>`
        : '<p>Đề xuất bỏ lịch đang hiển thị.</p>'}</details>` : ''}`;
}
