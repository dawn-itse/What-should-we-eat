import { escapeHtml as html } from './renderers.js';
import { fetchRestaurantList } from '../api/catalog.js';
import { fetchOwnerReports, rejectPriceReportApi, reviewContributionApi, verifyPriceReportApi } from '../api/feedback.js';
import { contributionLabels, renderEvidenceLink, renderOperationalProposal } from './reportFields.js';
import {
  fetchOwnedRestaurants, fetchOwnedVisitActivity, listOwnerApplications, saveOwnedOperations, saveOwnedPrice,
  saveOwnedVisibility, submitOwnerApplication
} from '../api/owner.js';
import {
  applicationStatus, localDateInput, readHoursInputs, renderApplicationDocuments,
  renderHoursInputs, toggleApplicationDocument
} from './ownerForms.js';
import { renderVisitActivity } from './ownerActivity.js';
import { normalizeDishText } from '../../../shared/dishText.mjs';

function applicationChoices({ restaurants, mine }) {
  const ownIds = new Set(mine.map((row) => row.restaurant_id));
  return restaurants.filter((row) => !ownIds.has(row.restaurant_id));
}

function bindApplicationRestaurantPicker(form, choices) {
  const input = form.querySelector('[role="combobox"]');
  const selected = form.elements.restaurant_id;
  const popup = form.querySelector('[data-owner-restaurant-popup]');
  const list = popup.querySelector('[role="listbox"]');
  const status = popup.querySelector('[role="status"]');
  const options = choices.map((row) => ({ ...row, searchName: normalizeDishText(row.name) }));
  let matches = [];
  let active = -1;

  function close() {
    popup.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function show() {
    const words = normalizeDishText(selected.value ? '' : input.value).split(' ');
    matches = options.filter((row) => words.every((word) => row.searchName.includes(word)));
    list.innerHTML = matches.map((row, index) => `
      <li id="owner-restaurant-option-${index}" role="option" data-option-index="${index}" aria-selected="false">${html(row.name)}</li>`).join('');
    status.textContent = matches.length ? '' : 'Không tìm thấy quán phù hợp.';
    active = -1;
    input.removeAttribute('aria-activedescendant');
    popup.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function choose(index) {
    const row = matches[index];
    selected.value = row.restaurant_id;
    input.value = row.name;
    input.setCustomValidity('');
    close();
  }

  input.addEventListener('focus', show);
  input.addEventListener('click', () => { if (popup.hidden) show(); });
  input.addEventListener('blur', close);
  input.addEventListener('input', () => {
    selected.value = '';
    input.setCustomValidity(input.value ? 'Vui lòng chọn quán từ danh sách.' : '');
    show();
  });
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !popup.hidden) {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!popup.hidden && active >= 0) choose(active);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (popup.hidden) show();
    if (matches.length === 0) return;
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = event.key === 'ArrowDown' ? Math.min(active + 1, matches.length - 1)
      : active < 0 ? matches.length - 1 : Math.max(active - 1, 0);
    const option = list.children[active];
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  });
  popup.addEventListener('pointerdown', (event) => {
    if (event.target.closest('[role="option"]')) event.preventDefault();
  });
  list.addEventListener('click', (event) => {
    const option = event.target.closest('[role="option"]');
    if (option) choose(Number(option.dataset.optionIndex));
  });
}

function renderApplications(data) {
  const { applications } = data;
  const pending = applications.some((row) => row.status === 'PENDING');
  return `
    ${pending ? '<p>Đơn của bạn đang chờ duyệt. Bạn có thể gửi đơn mới sau khi đơn này được xử lý.</p>' : `
      <form data-owner-form="apply" class="owner-box">
        <h3>Đăng ký chủ quán</h3>
        <div class="owner-restaurant-picker">
          <label for="owner-restaurant-search">Quán</label>
          <input id="owner-restaurant-search" class="form-input-field" type="search" role="combobox"
            placeholder="Gõ tên để chọn quán" autocomplete="off" aria-autocomplete="list"
            aria-expanded="false" aria-controls="owner-restaurant-options" required>
          <input type="hidden" name="restaurant_id">
          <div class="owner-restaurant-popup" data-owner-restaurant-popup hidden>
            <ul id="owner-restaurant-options" role="listbox" aria-label="Quán phù hợp"></ul>
            <p role="status"></p>
          </div>
        </div>
        <label>Tên chủ quán hiển thị<input class="form-input-field" name="owner_display_name" maxlength="200" required></label>
        <div class="owner-form-grid">
          <label>Số điện thoại<input class="form-input-field" name="phone" type="tel" maxlength="30" required></label>
          <label>Số CCCD<input class="form-input-field" name="id_number" inputmode="numeric" pattern="[0-9]{12}" maxlength="12" autocomplete="off" required></label>
          <label>Ảnh giấy phép kinh doanh<input class="form-input-field" name="license" type="file" accept="image/jpeg,image/png,image/webp" required></label>
          <label>Ảnh CCCD<input class="form-input-field" name="id" type="file" accept="image/jpeg,image/png,image/webp" required></label>
        </div>
        <p>Ảnh JPEG, PNG hoặc WebP, tối đa 3 MB mỗi ảnh.</p>
        <button class="btn-cta-primary" type="submit">Gửi đơn đăng ký</button>
      </form>`}
    <h3>Đơn của tôi</h3>
    ${applications.length ? applications.map((row) => `
      <article class="owner-box">
        <strong>${html(row.restaurant_name)} · ${applicationStatus[row.status]}</strong>
        <span>${html(row.owner_display_name)} · CCCD ${html(row.id_number_masked)}</span>
        ${row.reject_reason ? `<p>Lý do từ chối · ${html(row.reject_reason)}</p>` : ''}
        ${renderApplicationDocuments(row.application_id, false)}
      </article>`).join('') : '<p>Bạn chưa gửi đơn đăng ký.</p>'}`;
}

function renderClosure(restaurant) {
  const status = restaurant.visibility_status;
  if (status === 'CLOSED') {
    return restaurant.closed_by === 'OWNER'
      ? `<p>Quán đã đóng vĩnh viễn.</p>
         <button class="owner-secondary-button" data-owner-visibility="PUBLISHED" type="button">Mở lại quán</button>`
      : '<p>Quán đã đóng. Chỉ Quản trị viên có thể mở lại.</p>';
  }
  if (status !== 'PUBLISHED') return '<p>Quán đang ẩn. Chỉ Quản trị viên có thể công khai lại.</p>';
  const until = restaurant.temp_closed_until && new Date(restaurant.temp_closed_until) > new Date() ? restaurant.temp_closed_until : null;
  return `
    <form data-owner-form="closure" class="owner-box">
      <h3>Tạm nghỉ</h3>
      <div class="owner-form-grid">
        <label>Tạm nghỉ đến (giờ Việt Nam)
          <input class="form-input-field" type="datetime-local" name="until" value="${html(localDateInput(until))}" required>
        </label>
        <label>Lý do<input class="form-input-field" name="reason" maxlength="200" value="${until ? html(restaurant.temp_closed_reason) : ''}"></label>
      </div>
      <div class="owner-actions">
        <button class="owner-secondary-button" type="submit">Đặt tạm nghỉ</button>
        ${until ? '<button class="owner-secondary-button" data-owner-resume type="button">Kết thúc tạm nghỉ</button>' : ''}
      </div>
    </form>
    <button class="owner-secondary-button owner-danger-button" data-owner-visibility="CLOSED" type="button">Đóng cửa vĩnh viễn</button>`;
}

function renderRestaurantSelect(mine, restaurant) {
  return `<label>Quán
    <select class="form-input-field" data-owner-restaurant>
      ${mine.map((row) => `<option value="${html(row.restaurant_id)}" ${row === restaurant ? 'selected' : ''}>${html(row.name)}</option>`).join('')}
    </select>
  </label>`;
}

function renderOwned(mine, selectedId) {
  const restaurant = mine.find((row) => row.restaurant_id === selectedId) ?? mine[0];
  const itemForms = restaurant.menu_items.filter((item) => item.status === 'ACTIVE').map((item) => `
    <form class="owner-box" data-owner-form="price" data-item-id="${html(item.menu_item_id)}">
      <strong>${html(item.name)}</strong>
      <div class="owner-form-grid">
        <label>Giá thấp nhất (VNĐ)<input class="form-input-field" type="number" min="0" max="10000000" step="1" name="min" value="${html(item.current_price?.min_price)}" required></label>
        <label>Giá cao nhất (VNĐ)<input class="form-input-field" type="number" min="0" max="10000000" step="1" name="max" value="${html(item.current_price?.max_price)}"></label>
      </div>
      <button class="owner-secondary-button" type="submit">Lưu giá món</button>
    </form>`).join('');
  return `
    ${renderRestaurantSelect(mine, restaurant)}
    <div data-owned-restaurant="${html(restaurant.restaurant_id)}">
      <form data-owner-form="operations" class="owner-box">
        <h3>Thông tin vận hành</h3>
        <label>Mô tả<textarea class="form-textarea-field" name="description" maxlength="500">${html(restaurant.description)}</textarea></label>
        <div class="owner-form-grid">
          <label>Số điện thoại<input class="form-input-field" name="phone" type="tel" maxlength="30" value="${html(restaurant.phone)}"></label>
          <label>Chỗ đỗ xe
            <select class="form-input-field" name="parking">
              <option value="" ${restaurant.has_parking == null ? 'selected' : ''}>Chưa biết</option>
              <option value="true" ${restaurant.has_parking === true ? 'selected' : ''}>Có</option>
              <option value="false" ${restaurant.has_parking === false ? 'selected' : ''}>Không có</option>
            </select>
          </label>
          <label>Sức chứa (người)<input class="form-input-field" name="capacity" type="number" min="0" step="1" max="2147483647" value="${html(restaurant.capacity)}"></label>
        </div>
        ${renderHoursInputs(restaurant.hours, 'form-input-field')}
        <button class="btn-cta-primary" type="submit">Lưu thông tin vận hành</button>
      </form>
      ${renderClosure(restaurant)}
      <details class="owner-box"><summary>Giá món</summary>
        ${itemForms || '<p>Quán chưa có món đang bán.</p>'}
      </details>
    </div>`;
}

const REPORT_PAGE_SIZE = 20;
const reportStatuses = { PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Đã từ chối', ALL: 'Tất cả' };

function renderOwnerReports(result, status, offset) {
  const queue = result?.data;
  const priceCards = queue?.price_reports.map((row) => `
    <article class="owner-box">
      <strong>${html(row.restaurant_name)} · ${html(row.menu_item_name)} · ${row.report_type === 'WRONG_PRICE' ? 'Sai giá' : 'Thiếu giá'}</strong>
      <p>${html(row.comment)} ${renderEvidenceLink(row.evidence_uri)}</p>
      ${row.moderation_status === 'PENDING' ? `
        <form data-owner-form="review-price" data-report-id="${html(row.price_report_id)}" class="owner-box">
          <label>Giá xác minh (VNĐ)<input class="form-input-field" name="price" type="number" min="0" max="10000000" step="1" value="${html(row.observed_price)}"></label>
          <label>Ghi chú<input name="reviewNote" class="form-input-field" maxlength="500"></label>
          <div class="owner-actions">
            <button class="owner-secondary-button" type="submit" value="approve">Duyệt giá</button>
            <button class="owner-secondary-button" type="submit" value="clear">Duyệt và gỡ giá</button>
            <button class="owner-secondary-button" type="submit" value="reject">Từ chối</button>
          </div>
        </form>` : `<p>${reportStatuses[row.moderation_status]} · ${html(row.review_note)}</p>`}
    </article>`).join('') || '';
  const contributionCards = queue?.contributions.map((row) => {
    const payload = row.payload;
    return `
      <article class="owner-box">
        <strong>${html(row.restaurant_name)} · ${contributionLabels[row.contribution_type]}</strong>
        ${payload.note ? `<p>${html(payload.note)}</p>` : ''}
        ${payload.name ? `<p>Tên quán đề xuất · ${html(payload.name)}</p>` : ''}
        ${payload.address ? `<p>Địa chỉ đề xuất · ${html(payload.address)}</p>` : ''}
        ${payload.phone ? `<p>Số điện thoại đề xuất · ${html(payload.phone)}</p>` : ''}
        ${payload.dishName ? `<p>Món đề xuất · ${html(payload.dishName)}${payload.dishPrice != null ? ` · ${html(payload.dishPrice)} VNĐ` : ''}</p>` : ''}
        ${renderOperationalProposal(payload)}
        ${renderEvidenceLink(row.evidence_uri)}
        ${row.read_only ? `<p>${reportStatuses[row.status]} · Quản trị viên xử lý.</p>`
          : row.status === 'PENDING' ? `
            <form data-owner-form="review-contribution" data-report-id="${html(row.contribution_id)}" class="owner-box">
              ${payload.address && !payload.location ? `
                <div class="owner-form-grid">
                  <label>Vĩ độ đã kiểm tra<input name="latitude" type="number" min="-90" max="90" step="any" class="form-input-field" value="${html(payload.latitude)}"></label>
                  <label>Kinh độ đã kiểm tra<input name="longitude" type="number" min="-180" max="180" step="any" class="form-input-field" value="${html(payload.longitude)}"></label>
                </div>` : ''}
              <label>Ghi chú<input name="reviewNote" class="form-input-field" maxlength="500"></label>
              <div class="owner-actions">
                <button class="owner-secondary-button" type="submit" value="approve">Duyệt phản hồi</button>
                <button class="owner-secondary-button" type="submit" value="reject">Từ chối</button>
              </div>
            </form>` : `<p>${reportStatuses[row.status]} · ${html(row.review_note)}</p>`}
      </article>`;
  }).join('') || '';
  const total = queue ? Math.max(queue.price_counts[status], queue.contribution_counts[status]) : 0;
  return `
    <label>Trạng thái phản hồi
      <select class="form-input-field" data-owner-report-status>${Object.entries(reportStatuses).map(([value, label]) =>
        `<option value="${value}" ${status === value ? 'selected' : ''}>${label}</option>`).join('')}</select>
    </label>
    ${!result ? '<p role="status">Đang tải phản hồi…</p>' : !result.ok ? `<p role="alert">${html(result.error)}</p>` :
      (priceCards || contributionCards ? priceCards + contributionCards : '<p>Chưa có phản hồi trong mục này.</p>')}
    <div class="owner-actions">
      ${offset > 0 ? `<button class="owner-secondary-button" type="button" data-owner-report-page="${offset - REPORT_PAGE_SIZE}">Trang trước</button>` : ''}
      ${offset + REPORT_PAGE_SIZE < total ? `<button class="owner-secondary-button" type="button" data-owner-report-page="${offset + REPORT_PAGE_SIZE}">Trang sau</button>` : ''}
    </div>`;
}

export function mountOwnerPanel(sheet, { isCurrent, onChange }) {
  sheet.innerHTML = `
    <div class="modal-handle"></div>
    <div class="modal-header"><h2 class="modal-title">Chủ quán</h2>
      <button class="btn-close-modal" id="btnCloseModal" type="button" aria-label="Đóng">✕</button>
    </div>
    <section class="owner-panel">
      <p role="status" data-owner-message></p>
      <div data-owner-content>Đang tải thông tin chủ quán…</div>
    </section>`;
  const panel = sheet.querySelector('.owner-panel');
  const content = panel.querySelector('[data-owner-content]');
  const status = panel.querySelector('[data-owner-message]');
  const current = () => panel.isConnected && isCurrent();
  let tab = 'applications';
  let selectedId;
  let loading = false;
  let data;
  let reportStatus = 'PENDING';
  let reportOffset = 0;
  let reports;
  let reportRequest = 0;
  let activityTimer;
  let activityRequest;

  const activityRestaurant = () => data.mine.find((restaurant) => restaurant.restaurant_id === selectedId) ?? data.mine[0];

  function stopActivity() {
    clearTimeout(activityTimer);
    activityRequest?.abort();
  }

  async function loadActivity({ quiet = false } = {}) {
    stopActivity();
    if (tab !== 'activity' || !current()) return;
    const section = content.querySelector('[data-owner-activity]');
    const restaurant = activityRestaurant();
    if (!section || !restaurant) return;
    const controller = new AbortController();
    activityRequest = controller;
    if (!quiet) section.innerHTML = renderVisitActivity(null);
    const result = await fetchOwnedVisitActivity(restaurant.restaurant_id, controller.signal);
    if (controller.signal.aborted || !current() || tab !== 'activity' || !section.isConnected) return;
    section.innerHTML = renderVisitActivity(result);
    activityTimer = setTimeout(() => void loadActivity({ quiet: true }), 25_000);
  }

  function paint() {
    content.innerHTML = `
      <nav class="owner-actions" aria-label="Thông tin chủ quán">
        ${[['applications', 'Đăng ký chủ quán'], ...(data.mine.length ? [['mine', 'Quán của tôi'], ['reports', 'Duyệt phản hồi'], ['activity', 'Lượt đến']] : [])].map(([key, title]) =>
          `<button class="owner-secondary-button" data-owner-tab="${key}" type="button" aria-pressed="${key === tab}">${title}</button>`).join('')}
      </nav>
      ${tab === 'reports' ? renderOwnerReports(reports, reportStatus, reportOffset) :
        tab === 'activity' && data.mine.length ? `${renderRestaurantSelect(data.mine, activityRestaurant())}
          <button type="button" class="owner-secondary-button" data-owner-refresh-activity>Làm mới số lượt</button>
          <div data-owner-activity>${renderVisitActivity(null)}</div>` :
        tab === 'mine' && data.mine.length ? renderOwned(data.mine, selectedId) : renderApplications(data)}
      ${tab === 'applications' && data.next !== null ? '<button class="owner-secondary-button" data-owner-more type="button">Xem thêm đơn</button>' : ''}`;
    const applicationForm = content.querySelector('[data-owner-form="apply"]');
    if (applicationForm) bindApplicationRestaurantPicker(applicationForm, applicationChoices(data));
  }

  async function loadReports() {
    const version = ++reportRequest;
    reports = null;
    if (tab === 'reports') paint();
    const result = await fetchOwnerReports({ status: reportStatus, limit: REPORT_PAGE_SIZE, offset: reportOffset });
    if (!current() || version !== reportRequest) return;
    reports = result;
    if (tab === 'reports') paint();
  }

  async function refresh() {
    const [owned, applications, catalog] = await Promise.all([fetchOwnedRestaurants(), listOwnerApplications(), fetchRestaurantList()]);
    if (!current()) return;
    const failure = [owned, applications, catalog].find((response) => !response.ok);
    if (failure) {
      status.textContent = failure.error;
      if (!data) content.innerHTML = '<button type="button" class="owner-secondary-button" data-owner-retry>Thử lại</button>';
      return;
    }
    data = {
      mine: owned.data.restaurants, applications: applications.data.applications,
      next: applications.data.next_offset, restaurants: catalog.data
    };
    paint();
    if (tab === 'activity') void loadActivity();
  }

  async function perform(button, operation, message, reload = true) {
    if (loading) return;
    loading = true;
    button.disabled = true;
    status.textContent = '';
    try {
      const result = await operation();
      if (!current()) return;
      if (!result.ok) {
        status.textContent = result.error;
        return;
      }
      status.textContent = message;
      if (reload) {
        await refresh();
        if (current()) onChange();
      }
    } catch (error) {
      if (current()) status.textContent = error.message;
    } finally {
      button.disabled = false;
      loading = false;
    }
  }

  panel.addEventListener('submit', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const form = event.target;
    const type = form.dataset.ownerForm;
    const fd = new FormData(form);
    const id = form.closest('[data-owned-restaurant]')?.dataset.ownedRestaurant;
    const button = event.submitter ?? form.querySelector('[type="submit"]');
    if (type === 'review-price' || type === 'review-contribution') {
      const reportId = form.dataset.reportId;
      const decision = button.value;
      const reviewNote = fd.get('reviewNote');
      const editedData = {};
      for (const key of ['latitude', 'longitude']) if (fd.get(key)) editedData[key] = Number(fd.get(key));
      return void perform(button, async () => {
        const result = type === 'review-contribution'
          ? await reviewContributionApi(reportId, { decision: decision === 'reject' ? 'REJECTED' : 'APPROVED', reviewNote, editedData, portal: 'owner' })
          : decision === 'reject' ? await rejectPriceReportApi(reportId, reviewNote, 'owner')
            : await verifyPriceReportApi(reportId, fd.get('price'), { reviewNote, clearToNoPrice: decision === 'clear', portal: 'owner' });
        if (result.ok && current()) {
          await loadReports();
          if (current()) onChange();
        }
        return result;
      }, 'Đã xử lý phản hồi.', false);
    }
    if (type === 'apply') {
      return void perform(button, () => {
        if (['license', 'id'].some((key) => fd.get(key).size > 3 * 1024 * 1024)) throw new Error('Mỗi ảnh giấy tờ tối đa 3 MB.');
        return submitOwnerApplication(fd);
      }, 'Đã gửi đơn đăng ký.');
    }
    if (type === 'operations') {
      return void perform(button, () => saveOwnedOperations(id, {
        phone: fd.get('phone').trim() || null, description: fd.get('description').trim() || null,
        has_parking: fd.get('parking') ? fd.get('parking') === 'true' : null,
        capacity: fd.get('capacity') === '' ? null : Number(fd.get('capacity')),
        hours: readHoursInputs(fd)
      }), 'Đã lưu thông tin vận hành.');
    }
    if (type === 'closure') {
      return void perform(button, () => saveOwnedOperations(id, {
        temp_closed_until: fd.get('until') + '+07:00', temp_closed_reason: fd.get('reason').trim() || null
      }), 'Đã đặt tạm nghỉ.');
    }
    if (type === 'price') {
      return void perform(button, async () => {
        const result = await saveOwnedPrice(id, form.dataset.itemId, {
          min_price: Number(fd.get('min')), ...(fd.get('max') !== '' && { max_price: Number(fd.get('max')) })
        });
        if (result.ok && current()) {
          const item = data.mine.find((row) => row.restaurant_id === id)?.menu_items.find((row) => row.menu_item_id === form.dataset.itemId);
          if (item) item.current_price = result.data.menu_item.current_price;
          onChange();
        }
        return result;
      }, 'Đã lưu giá món.', false);
    }
  });

  panel.addEventListener('change', (event) => {
    if (event.target.matches('[data-owner-report-status]')) {
      reportStatus = event.target.value;
      reportOffset = 0;
      return void loadReports();
    }
    if (!event.target.matches('[data-owner-restaurant]')) return;
    selectedId = event.target.value;
    paint();
    if (tab === 'activity') void loadActivity();
  });

  panel.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || button.type === 'submit') return;
    event.stopPropagation();
    if (button.matches('[data-owner-document-toggle]')) return toggleApplicationDocument(button);
    if (button.matches('[data-owner-retry]')) return void refresh();
    if (button.matches('[data-owner-refresh-activity]')) return void loadActivity({ quiet: true });
    if (button.dataset.ownerTab) {
      stopActivity();
      tab = button.dataset.ownerTab;
      status.textContent = '';
      if (tab === 'reports') return void loadReports();
      paint();
      if (tab === 'activity') void loadActivity();
      return;
    }
    if (button.dataset.ownerReportPage !== undefined) {
      reportOffset = Number(button.dataset.ownerReportPage);
      return void loadReports();
    }
    if (button.matches('[data-owner-more]')) {
      return void perform(button, async () => {
        const result = await listOwnerApplications({ offset: data.next });
        if (result.ok && current()) {
          data.applications.push(...result.data.applications);
          data.next = result.data.next_offset;
          paint();
        }
        return result;
      }, '', false);
    }
    const id = button.closest('[data-owned-restaurant]')?.dataset.ownedRestaurant;
    if (button.matches('[data-owner-resume]')) {
      return void perform(button, () => saveOwnedOperations(id, { temp_closed_until: null }), 'Quán đã kết thúc tạm nghỉ.');
    }
    const visibility = button.dataset.ownerVisibility;
    if (visibility === 'CLOSED' && !window.confirm('Đóng cửa vĩnh viễn sẽ ẩn quán khỏi kết quả tìm kiếm. Bạn có muốn đóng quán?')) return;
    if (visibility) void perform(button, () => saveOwnedVisibility(id, visibility), visibility === 'CLOSED' ? 'Đã đóng quán.' : 'Đã mở lại quán.');
  });

  void refresh();
}
