import { escapeHtml } from './renderers.js';
import { applicationFileUrl } from '../api/owner.js';

export const applicationStatus = { PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Từ chối' };
const days = ['Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy', 'Chủ nhật'];
const localClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short'
});

export function localDateInput(iso) {
  return iso ? localClock.format(new Date(iso)).replace(' ', 'T') : '';
}

export function renderHoursInputs(hours, inputClass) {
  return `
    <fieldset>
      <legend>Giờ mở cửa theo ngày</legend>
      <p>Nhập các ca cách nhau bằng dấu phẩy, ví dụ 06:00-11:00, 17:00-22:00. Dùng 17:00-02:00 cho ca qua đêm và 00:00-00:00 cho cả ngày.</p>
      <div class="owner-form-grid">${days.map((day, index) => {
        const value = hours.filter((slot) => slot.weekday === index + 1)
          .map((slot) => `${slot.open_time}-${slot.close_time}`).join(', ');
        return `<label>${day}<input class="${inputClass}" name="hours-${index + 1}" value="${escapeHtml(value)}"></label>`;
      }).join('')}</div>
    </fieldset>`;
}

export function readHoursInputs(fd) {
  const hours = [];
  for (const [index, day] of days.entries()) {
    const value = fd.get(`hours-${index + 1}`).trim();
    if (!value) continue;
    for (const slot of value.split(',')) {
      const match = /^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})$/.exec(slot.trim());
      if (!match) throw new Error(`Ca của ${day} cần có dạng 06:00-11:00.`);
      hours.push({ weekday: index + 1, open_time: match[1], close_time: match[2] });
    }
  }
  return hours;
}

export function renderApplicationDocuments(id, admin) {
  return `<details class="owner-documents">
    <summary>Ảnh giấy tờ</summary>
    <div class="owner-form-grid">
      ${[['license', 'Giấy phép kinh doanh'], ['id', 'Căn cước công dân']].map(([kind, label]) => `
        <figure class="owner-document">
          <figcaption>${label}</figcaption>
          <div class="owner-document-frame">
            <img loading="lazy" referrerpolicy="no-referrer" src="${escapeHtml(applicationFileUrl(id, kind, { admin }))}" alt="Ảnh ${label}">
          </div>
          <button class="owner-secondary-button" type="button" data-owner-document-toggle aria-pressed="false">Hiện ảnh</button>
        </figure>`).join('')}
    </div>
  </details>`;
}

export function toggleApplicationDocument(button) {
  const revealed = button.closest('.owner-document').classList.toggle('is-revealed');
  button.setAttribute('aria-pressed', String(revealed));
  button.textContent = revealed ? 'Làm mờ ảnh' : 'Hiện ảnh';
}
