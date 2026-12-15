import { escapeHtml } from './renderers.js';

const localClock = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit'
});

export function renderVisitActivity(result) {
  if (!result) return '<p role="status">Đang tải dữ liệu lượt đến…</p>';
  if (!result.ok) return `<p role="alert">${escapeHtml(result.error)}</p>`;
  const data = result.data;
  const max = Math.max(1, ...data.arrival_buckets.map((bucket) => bucket.count));
  const time = localClock.format(new Date(data.as_of));
  return `
    <section class="owner-box">
      <dl class="owner-activity-totals">
        <div><dt>Đang trên đường</dt><dd>${data.en_route}</dd></div>
        <div><dt>Ước tính đang ở quán</dt><dd>${data.at_restaurant}</dd></div>
        <div><dt>Sắp đến trong 1 giờ</dt><dd>${data.arriving_in_next_hour}</dd></div>
      </dl>
      <figure class="owner-arrivals">
        <figcaption>Lượt dự kiến đến trong 60 phút tới</figcaption>
        <ol class="owner-arrivals-chart">
          ${data.arrival_buckets.map((bucket) => `
            <li aria-label="${bucket.from_minutes}–${bucket.to_minutes} phút, ${bucket.count} người">
              <div class="owner-arrivals-track" aria-hidden="true">
                <div class="owner-arrivals-fill" style="height:${100 * bucket.count / max}%"><span>${bucket.count}</span></div>
              </div>
              <span aria-hidden="true">${bucket.from_minutes}–${bucket.to_minutes} phút</span>
            </li>`).join('')}
        </ol>
      </figure>
      <p>Đây là ước tính tối thiểu, chỉ tính người dùng Ăn Gì Đây đã xác nhận sẽ ăn.</p>
      <p>Cập nhật lúc ${time} (giờ Việt Nam)${data.is_open ? '' : ' · Quán chưa mở để nhận lượt mới'}</p>
    </section>`;
}
