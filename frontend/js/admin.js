/**
 * Dedicated Admin Portal Controller (Login + User Reports & Contributions Moderation)
 * Separated completely from the public user frontend (index.html).
 * Strictly aligned with ERD schema:
 * - PRICE_REPORT: report_type (WRONG_PRICE | MISSING_PRICE), reviewed_by, review_note, reviewed_at
 * - PRICE_ASSERTION: is_current (supports updating price OR clearing to NO_PRICE)
 * - CONTRIBUTION: payload (jsonb), top-level evidence_uri, restaurant_id nullable for NEW_RESTAURANT
 * - RESTAURANT: visibility_status (PUBLISHED/CLOSED/SUSPENDED/REJECTED/PENDING) + verified_at/verified_by
 *   ("Đã xác minh" = verified_at IS NOT NULL; verification covers the restaurant including its prices)
 */

import { getAdminSession, setAuthSession } from './state.js';
import { formatK } from './components/format.js';
import {
  fetchRestaurantList, fetchAdminRestaurant, saveRestaurantOperationalInfo, setAdminRestaurantVisibility,
  setRestaurantVerified, withdrawMenuPrice
} from './api/catalog.js';
import { listOwnerApplications, reviewOwnerApplication } from './api/owner.js';
import { contributionLabels, renderEvidenceLink, renderOperationalProposal } from './components/reportFields.js';
import {
  applicationStatus, localDateInput, readHoursInputs, renderApplicationDocuments,
  renderHoursInputs, toggleApplicationDocument
} from './components/ownerForms.js';
import { fetchAdminSearchAreas, saveSearchArea } from './api/geo.js';
import { bindAddressLookup, getSelectedLocation } from './components/addressLookup.js';
import { requestAuth } from './api/auth.js';
import {
  fetchAdminModerationData,
  verifyPriceReportApi,
  rejectPriceReportApi,
  reviewContributionApi
} from './api/feedback.js';

const rootEl = document.getElementById('adminAppRoot');

const adminState = {
  moderationScope: 'assigned',
  activeTab: 'price-reports', // 'price-reports' | 'contributions' | 'restaurants' | 'audit'
  priceFilter: 'PENDING', // 'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'
  contribFilter: 'PENDING', // 'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'
  loginError: '',
  sections: {},
  openRestaurant: null,
  menu: null
};
let ownerApplicationFilter = 'PENDING';
let ownerApplicationOffset = 0;
let ownerApplicationVersion = 0;

const PRICE_REPORT_TYPE_LABELS = {
  WRONG_PRICE: 'Sai giá',
  MISSING_PRICE: 'Thiếu giá (No price)'
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDateTime(iso) {
  if (!iso) return '';
  return String(iso).replace('T', ' ').slice(0, 16);
}

function getPayloadObj(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

let toastTimer = null;
function showToast(message, type = 'info') {
  let el = document.getElementById('adminToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'adminToast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.className = `admin-toast ${type} show`;
  el.textContent = message;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
}

function renderLoginScreen() {
  return `
    <div class="admin-login-shell">
      <div class="admin-login-card">
        <div class="admin-login-brand">
          <div>
            <h1>Admin Portal</h1>
            <p>Ăn Gì Đây · Trang kiểm duyệt độc lập</p>
          </div>
        </div>

        <p class="admin-login-desc">
          Đăng nhập bằng tài khoản Quản trị viên để kiểm duyệt báo cáo và đóng góp.
        </p>

        ${adminState.loginError ? `<div class="admin-error-box">${escapeHtml(adminState.loginError)}</div>` : ''}

        <form id="adminLoginForm">
          <div class="admin-form-group">
            <label for="adminEmail">Email Quản trị viên</label>
            <input
              id="adminEmail"
              name="email"
              type="email"
              class="admin-input"
              placeholder="admin.moderator@angiday.vn"
              autocomplete="username"
              required
            />
          </div>

          <div class="admin-form-group">
            <label for="adminPassword">Mật khẩu</label>
            <input
              id="adminPassword"
              name="password"
              type="password"
              class="admin-input"
              placeholder="Nhập mật khẩu Admin"
              autocomplete="current-password"
              required
            />
          </div>

          <button type="submit" class="btn-admin-primary" style="width:100%;margin-top:4px;">
            Đăng nhập trang Admin
          </button>
        </form>

        <div class="admin-login-footer">
          <a href="./index.html" class="btn-link-muted">Quay lại giao diện người dùng</a>
        </div>
      </div>
    </div>
  `;
}

function renderFilterPills(filterKey, currentValue, counts) {
  const options = [
    ['PENDING', `Chờ duyệt (${counts.PENDING || 0})`],
    ['APPROVED', `Đã duyệt (${counts.APPROVED || 0})`],
    ['REJECTED', `Từ chối (${counts.REJECTED || 0})`],
    ['ALL', `Tất cả (${counts.ALL || 0})`]
  ];
  return `
    <div class="admin-filter-pills">
      ${options
        .map(
          ([val, label]) => `
          <button type="button" class="admin-filter-pill ${currentValue === val ? 'active' : ''}" data-filter-key="${filterKey}" data-filter-val="${val}">
            ${label}
          </button>
        `
        )
        .join('')}
    </div>
  `;
}

function renderQueueFilter() {
  return `<label>Hàng đợi
    <select class="admin-input admin-input-sm" data-moderation-scope>
      <option value="assigned" ${adminState.moderationScope === 'assigned' ? 'selected' : ''}>Admin phụ trách</option>
      <option value="all" ${adminState.moderationScope === 'all' ? 'selected' : ''}>Xem tất cả</option>
    </select>
  </label>`;
}

function renderPriceReportsSection(allReports) {
  const counts = {
    ALL: allReports.length,
    PENDING: allReports.filter((r) => r.moderation_status === 'PENDING').length,
    APPROVED: allReports.filter((r) => r.moderation_status === 'APPROVED').length,
    REJECTED: allReports.filter((r) => r.moderation_status === 'REJECTED').length
  };
  const filtered =
    adminState.priceFilter === 'ALL'
      ? allReports
      : allReports.filter((r) => r.moderation_status === adminState.priceFilter);

  return `
    <div class="admin-filter-row">
      ${renderFilterPills('priceFilter', adminState.priceFilter, counts)}
      <span style="font-size:0.78rem;color:var(--text-secondary);">
        Gồm 2 loại: WRONG_PRICE (sai giá) và MISSING_PRICE (bổ sung giá cho món No price).
      </span>
    </div>

    <div class="admin-cards-list">
      ${
        filtered.length === 0
          ? `<div class="admin-empty-state">Không có báo cáo giá nào trong mục này.</div>`
          : filtered
              .map((pr) => {
                const reportedWrongText =
                  pr.reported_wrong_price !== null && pr.reported_wrong_price !== undefined
                    ? formatK(pr.reported_wrong_price)
                    : 'No price';
                const currentPriceText =
                  pr.current_price !== null && pr.current_price !== undefined
                    ? formatK(pr.current_price)
                    : 'No price';
                const suggestedText =
                  pr.observed_price !== null && pr.observed_price !== undefined
                    ? formatK(pr.observed_price)
                    : 'Không nhập';
                const statusClass = pr.moderation_status.toLowerCase();
                const typeLabel = PRICE_REPORT_TYPE_LABELS[pr.report_type] || pr.report_type;

                return `
                <article class="admin-item-card">
                  <div class="admin-item-head">
                    <div>
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
                        <span class="status-pill type-tag">${escapeHtml(typeLabel)}</span>
                        <span class="admin-item-title">${escapeHtml(pr.menu_item_name)}</span>
                      </div>
                      <div class="admin-item-meta">
                        ${escapeHtml(pr.restaurant_name)} · Người báo: <strong>${escapeHtml(pr.submitted_by_name)}</strong> · ${formatDateTime(pr.submitted_at)}
                      </div>
                    </div>
                    <span class="status-pill ${statusClass}">${escapeHtml(pr.moderation_status)}</span>
                  </div>

                  <div class="admin-info-grid">
                    <div>Giá bị báo sai: <strong style="color:#B91C1C;">${escapeHtml(reportedWrongText)}</strong></div>
                    <div>Giá đang hiển thị: <strong>${escapeHtml(currentPriceText)}</strong></div>
                    <div>Giá đề xuất: <strong style="color:var(--primary);">${escapeHtml(suggestedText)}</strong></div>
                    <div>
                      Minh chứng:
                      ${
                        renderEvidenceLink(pr.evidence_uri) || `<span style="color:var(--text-muted);">Không có</span>`
                      }
                    </div>
                  </div>

                  ${pr.comment ? `<p class="admin-quote">“${escapeHtml(pr.comment)}”</p>` : ''}

                  ${
                    pr.moderation_status === 'PENDING'
                      ? `
                        <form class="admin-action-box admin-verify-price-form" data-report-id="${pr.price_report_id}">
                          <div class="admin-action-box-title">Xác minh lại & cập nhật đúng giá hiển thị (hoặc gỡ về No price)</div>
                          <div class="admin-edit-grid">
                            <input
                              type="number"
                              name="verifiedPrice"
                              class="admin-input admin-input-sm"
                              value="${pr.observed_price ?? pr.reported_wrong_price ?? ''}"
                              placeholder="Nhập giá đúng (VNĐ)"
                              min="0"
                              step="1000"
                              required
                            />
                            <input
                              type="text"
                              name="reviewNote"
                              class="admin-input admin-input-sm"
                              placeholder="Ghi chú kiểm duyệt (review_note)..."
                            />
                          </div>
                          <div class="admin-action-row">
                            <button type="submit" class="btn-admin-verify">Xác minh & Cập nhật giá</button>
                            ${
                              pr.current_price !== null
                                ? `<button type="button" class="btn-admin-secondary" data-action="clear-report-price" data-report-id="${pr.price_report_id}">Gỡ giá về No price</button>`
                                : ''
                            }
                            <button type="button" class="btn-admin-danger" data-action="reject-price-report" data-report-id="${pr.price_report_id}">
                              Từ chối
                            </button>
                          </div>
                        </form>
                      `
                      : `<div style="font-size:0.81rem;color:${pr.moderation_status === 'REJECTED' ? '#B91C1C' : '#047857'};font-weight:700;">
                          ${pr.moderation_status === 'REJECTED' ? 'Đã từ chối' : 'Đã duyệt'}
                          ${pr.reviewed_by_name ? ` bởi ${escapeHtml(pr.reviewed_by_name)}` : ''}
                          ${pr.reviewed_at ? ` (${formatDateTime(pr.reviewed_at)})` : ''}
                          ${pr.review_note ? ` · ${escapeHtml(pr.review_note)}` : ''}
                        </div>`
                  }
                </article>
              `;
              })
              .join('')
      }
    </div>
  `;
}

function renderContributionsSection(contributions) {
  const counts = {
    ALL: contributions.length,
    PENDING: contributions.filter((c) => c.status === 'PENDING').length,
    APPROVED: contributions.filter((c) => c.status === 'APPROVED').length,
    REJECTED: contributions.filter((c) => c.status === 'REJECTED').length
  };
  const filtered =
    adminState.contribFilter === 'ALL'
      ? contributions
      : contributions.filter((c) => c.status === adminState.contribFilter);

  return `
    <div class="admin-filter-row">
      ${renderFilterPills('contribFilter', adminState.contribFilter, counts)}
      <span style="font-size:0.78rem;color:var(--text-secondary);">
        Admin kiểm tra, chỉnh sửa lại thông tin chính xác rồi duyệt để cập nhật lên bảng gốc.
      </span>
    </div>

    <div class="admin-cards-list">
      ${
        filtered.length === 0
          ? `<div class="admin-empty-state">Không có đóng góp / báo cáo nào trong mục này.</div>`
          : filtered
              .map((c) => {
                const payload = getPayloadObj(c.payload);
                const typeLabel = contributionLabels[c.contribution_type] || c.contribution_type;
                const proposedName = payload.name || '';
                const proposedAddress = payload.address || '';
                const firstDish = payload.dishName || '';
                const firstDishPrice = payload.dishPrice ?? '';
                const statusClass = c.status.toLowerCase();
                const showRestaurantFields =
                  c.contribution_type === 'NEW_RESTAURANT' || c.contribution_type === 'RESTAURANT_CORRECTION';
                const showMenuFields =
                  c.contribution_type === 'NEW_RESTAURANT' || c.contribution_type === 'MENU_CORRECTION';

                return `
                <article class="admin-item-card">
                  <div class="admin-item-head">
                    <div>
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
                        <span class="status-pill type-tag">${escapeHtml(typeLabel)}</span>
                        <span class="admin-item-title">${escapeHtml(proposedName || c.restaurant_name || 'Đóng góp cộng đồng')}</span>
                      </div>
                      <div class="admin-item-meta">
                        Người gửi: <strong>${escapeHtml(c.submitted_by_name)}</strong> · ${formatDateTime(c.submitted_at)}
                      </div>
                    </div>
                    <span class="status-pill ${statusClass}">${escapeHtml(c.status)}</span>
                  </div>

                  <div class="admin-info-grid">
                    <div>Quán liên quan: <strong>${escapeHtml(c.restaurant_id ? c.restaurant_name : 'Quán mới (restaurant_id = NULL)')}</strong></div>
                    <div>Địa chỉ đề xuất: <strong>${escapeHtml(proposedAddress || 'Theo quán gốc')}</strong></div>
                    ${firstDish ? `<div>Món đề xuất: <strong>${escapeHtml(firstDish)}</strong> (${firstDishPrice !== '' ? formatK(firstDishPrice) : 'No price'})</div>` : ''}
                    <div>
                      Minh chứng:
                      ${
                        renderEvidenceLink(c.evidence_uri) || `<span style="color:var(--text-muted);">Không có</span>`
                      }
                    </div>
                  </div>

                  ${payload.note ? `<p class="admin-quote">“${escapeHtml(payload.note)}”</p>` : ''}
                  ${c.contribution_type === 'OPERATIONAL_INFO_REPORT' ? renderOperationalProposal(payload) : ''}

                  ${
                    c.status === 'PENDING'
                      ? `
                        <form class="admin-action-box admin-approve-contrib-form" data-contrib-id="${c.contribution_id}">
                          <div class="admin-action-box-title">
                            ${
                              c.contribution_type === 'CLOSED_REPORT'
                                ? 'Xác nhận quán đã đóng cửa (chuyển visibility_status sang CLOSED)'
                                : 'Xác minh & chỉnh sửa thông tin chính xác trước khi hiển thị'
                            }
                          </div>
                          ${
                            showRestaurantFields
                              ? `
                                <div class="admin-edit-grid">
                                  <input type="text" name="editName" class="admin-input admin-input-sm" value="${escapeHtml(proposedName || c.restaurant_name || '')}" placeholder="Tên quán chuẩn" />
                                  <div>
                                    <input type="text" name="editAddress" class="admin-input admin-input-sm" data-goong-address autocomplete="off" aria-label="Địa chỉ chuẩn" maxlength="200" value="${escapeHtml(proposedAddress)}" placeholder="Địa chỉ chuẩn" />
                                    <div class="geo-address-options" data-goong-options aria-live="polite"></div>
                                  </div>
                                </div>
                                <details>
                                  <summary>Nhập tọa độ nếu dùng địa chỉ thủ công</summary>
                                  <div class="admin-edit-grid">
                                    <input type="number" name="editLatitude" class="admin-input admin-input-sm" aria-label="Vĩ độ" placeholder="Vĩ độ (latitude)" min="-90" max="90" step="any" />
                                    <input type="number" name="editLongitude" class="admin-input admin-input-sm" aria-label="Kinh độ" placeholder="Kinh độ (longitude)" min="-180" max="180" step="any" />
                                  </div>
                                </details>
                              `
                              : ''
                          }
                          ${
                            showMenuFields
                              ? `
                                <div class="admin-edit-grid">
                                  <input type="text" name="editDishName" class="admin-input admin-input-sm" value="${escapeHtml(firstDish)}" placeholder="Tên món chuẩn" />
                                  <input type="number" name="editDishPrice" class="admin-input admin-input-sm" value="${escapeHtml(firstDishPrice)}" placeholder="Giá chuẩn (bỏ trống = No price)" min="0" step="1000" />
                                </div>
                              `
                              : ''
                          }
                          <input type="text" name="reviewNote" class="admin-input admin-input-sm" value="Admin đã xác minh chính xác & cập nhật hiển thị" placeholder="Ghi chú kiểm duyệt..." />
                          <div class="admin-action-row">
                            <button type="submit" class="btn-admin-verify">Xác minh & Lưu hiển thị</button>
                            <button type="button" class="btn-admin-danger" data-action="reject-contrib" data-contrib-id="${c.contribution_id}">
                              Từ chối
                            </button>
                          </div>
                        </form>
                      `
                      : `<div style="font-size:0.81rem;color:${c.status === 'REJECTED' ? '#B91C1C' : '#047857'};font-weight:700;">
                          ${c.status === 'REJECTED' ? 'Đã từ chối' : 'Đã xác minh & áp dụng'} bởi ${escapeHtml(c.reviewed_by_name || 'Admin')} · ${escapeHtml(c.review_note || '')}
                        </div>`
                  }
                </article>
              `;
              })
              .join('')
      }
    </div>
  `;
}

function renderRestaurantsSection(restaurants) {
  return `
    <div class="admin-cards-list">
      ${restaurants
        .map((r) => {
          const vis = r.visibility_status || 'PUBLISHED';
          const isPublished = vis === 'PUBLISHED';
          const pendingDiscovery = vis === 'PENDING' && r.source_type === 'GOONG_DISCOVERY';
          return `
            <article class="admin-item-card">
              <div class="admin-item-head">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
                    <span class="admin-item-title">${escapeHtml(r.name)}</span>
                    <span class="status-pill ${r.verified ? 'verified' : 'unverified'}">
                      ${r.verified ? 'Đã xác minh' : 'Chưa xác minh'}
                    </span>
                    ${!isPublished ? `<span class="status-pill suspended">${escapeHtml(vis)}</span>` : ''}
                  </div>
                  <div class="admin-item-meta">
                    ${escapeHtml(r.primary_location?.address_text || 'Chưa có địa chỉ')} · ${pendingDiscovery
                      ? 'Nguồn Goong · Chưa xác nhận món và giá'
                      : `SĐT: ${escapeHtml(r.phone || 'Chưa có')}`}
                    ${r.verified_at ? ` · Xác minh lúc ${formatDateTime(r.verified_at)}` : ''}
                  </div>
                </div>
                ${pendingDiscovery ? '' : `<div>
                  <button
                    type="button"
                    class="${r.verified ? 'btn-admin-secondary' : 'btn-admin-verify'}"
                    data-action="toggle-rest-verified"
                    data-id="${r.restaurant_id}"
                    data-next-verified="${r.verified ? 'false' : 'true'}"
                  >
                    ${r.verified ? 'Đổi sang Chưa xác minh' : 'Đánh dấu Đã xác minh'}
                  </button>
                </div>`}
              </div>

              <button type="button" class="btn-admin-secondary" data-action="admin-menu" data-id="${r.restaurant_id}">
                ${adminState.openRestaurant === r.restaurant_id ? 'Ẩn chi tiết' : 'Xem chi tiết'}
              </button>
              ${vis === 'CLOSED' ? `<button type="button" class="btn-admin-secondary" data-admin-reopen="${escapeHtml(r.restaurant_id)}">Mở lại quán</button>` : ''}
              ${adminState.openRestaurant === r.restaurant_id ? renderRestaurantMenu() : ''}
            </article>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderRestaurantMenu() {
  const menu = adminState.menu;
  if (!menu) return '<p role="status">Đang tải thực đơn…</p>';
  if (!menu.ok) return `<p role="alert">${escapeHtml(menu.error)}</p>`;
  const items = menu.data.menu_items;
  const operations = renderOperationalForm(menu.data);
  if (!items.length) return `${operations}<p>Quán chưa có món trong catalog.</p>`;
  return `${operations}<div class="admin-menu-chips">${items.map((item) => `
    <span class="admin-menu-chip">
      ${escapeHtml(item.name)}:
      <strong>${item.current_price ? formatK(item.current_price.min_price) : 'No price'}</strong>
      ${item.current_price ? `<button type="button" class="btn-link-muted" data-action="clear-menu-price"
        data-item-id="${item.menu_item_id}">Gỡ giá</button>` : ''}
    </span>`).join('')}</div>`;
}

function renderOperationalForm(restaurant) {
  const closedUntil = localDateInput(restaurant.temp_closed_until);
  return `
    <form class="admin-action-box" data-operational-form data-restaurant-id="${escapeHtml(restaurant.restaurant_id)}">
      <h4>Thông tin vận hành</h4>
      <div class="admin-edit-grid">
        <label>Tên chủ quán hiển thị
          <input class="admin-input admin-input-sm" name="ownerDisplayName" maxlength="200" value="${escapeHtml(restaurant.owner_display_name)}">
        </label>
        <label>Chỗ đỗ xe
          <select class="admin-input admin-input-sm" name="hasParking">
            <option value="" ${restaurant.has_parking == null ? 'selected' : ''}>Chưa biết</option>
            <option value="true" ${restaurant.has_parking === true ? 'selected' : ''}>Có</option>
            <option value="false" ${restaurant.has_parking === false ? 'selected' : ''}>Không có</option>
          </select>
        </label>
        <label>Sức chứa (người)
          <input class="admin-input admin-input-sm" type="number" name="capacity" min="0" max="2147483647" step="1" value="${escapeHtml(restaurant.capacity)}">
        </label>
      </div>
      <div class="admin-edit-grid">
        <label>Tạm nghỉ đến (giờ Việt Nam)
          <input class="admin-input admin-input-sm" type="datetime-local" name="closedUntil" value="${escapeHtml(closedUntil)}">
        </label>
        <label>Lý do tạm nghỉ
          <input class="admin-input admin-input-sm" name="closedReason" maxlength="200" value="${escapeHtml(restaurant.temp_closed_reason)}">
        </label>
      </div>
      ${renderHoursInputs(restaurant.hours, 'admin-input admin-input-sm')}
      <button type="submit" class="btn-admin-verify">Lưu thông tin vận hành</button>
    </form>`;
}

function renderAuditSection(auditEvents) {
  return `
    <div class="admin-cards-list">
      ${
        auditEvents.length === 0
          ? `<div class="admin-empty-state">Chưa có nhật ký kiểm duyệt nào.</div>`
          : auditEvents
              .map(
                (ev) => `
              <article class="admin-item-card" style="padding:14px 18px;">
                <div class="admin-item-head" style="margin-bottom:6px;">
                  <div>
                    <div class="admin-item-title" style="font-size:0.9rem;">${escapeHtml(ev.action)}</div>
                    <div class="admin-item-meta">
                      Entity: <code>${escapeHtml(ev.entity_type)}(${escapeHtml(String(ev.entity_id).slice(-8))})</code> · Bởi: <strong>${escapeHtml(ev.actor_name)}</strong>
                    </div>
                  </div>
                  <span style="font-size:0.76rem;color:var(--text-muted);">${formatDateTime(ev.occurred_at)}</span>
                </div>
                <div style="font-size:0.75rem;font-family:monospace;background:#FAF6F1;padding:8px 10px;border-radius:9px;word-break:break-all;">
                  <div>Before: ${escapeHtml(JSON.stringify(ev.before_data))}</div>
                  <div style="color:#047857;margin-top:3px;">After: ${escapeHtml(JSON.stringify(ev.after_data))}</div>
                </div>
              </article>
            `
              )
              .join('')
      }
    </div>
  `;
}

function renderSearchAreasSection(areas) {
  const nextOrder = Math.min(10000, Math.max(0, ...areas.map((area) => area.display_order)) + 1);
  return `
    <div class="admin-cards-list">
      ${[null, ...areas].map((area) => `
        <article class="admin-item-card">
          <div class="admin-item-title">${area ? escapeHtml(area.name) : 'Thêm khu vực'}</div>
          <form class="admin-action-box" data-search-area-form data-area-id="${escapeHtml(area?.area_id)}">
            <div class="admin-edit-grid">
              <label>Tên khu vực
                <input class="admin-input admin-input-sm" name="areaName" required maxlength="100" value="${escapeHtml(area?.name)}" />
              </label>
              <label>Tên trên nút chọn
                <input class="admin-input admin-input-sm" name="shortLabel" required maxlength="40" value="${escapeHtml(area?.short_label)}" />
              </label>
              <div>
                <label for="anchor-${area?.area_id ?? 'new'}">Địa chỉ điểm mốc</label>
                <input class="admin-input admin-input-sm" id="anchor-${area?.area_id ?? 'new'}" name="anchorAddress" data-goong-address autocomplete="off" required maxlength="500" value="${escapeHtml(area?.anchor_address)}" />
                <div class="geo-address-options" data-goong-options aria-live="polite"></div>
              </div>
              <label>Thứ tự hiển thị
                <input class="admin-input admin-input-sm" name="displayOrder" type="number" min="0" max="10000" step="1" required value="${area?.display_order ?? nextOrder}" />
              </label>
            </div>
            ${area ? `<p class="admin-item-meta">Tọa độ hiện tại: ${area.anchor_latitude}, ${area.anchor_longitude}</p>` : ''}
            <details>
              <summary>Nhập tọa độ thủ công</summary>
              <div class="admin-edit-grid">
                <input class="admin-input admin-input-sm" type="number" name="anchorLatitude" aria-label="Vĩ độ" placeholder="Vĩ độ" min="-90" max="90" step="any" />
                <input class="admin-input admin-input-sm" type="number" name="anchorLongitude" aria-label="Kinh độ" placeholder="Kinh độ" min="-180" max="180" step="any" />
              </div>
            </details>
            <div class="admin-action-row">
              <label><input type="checkbox" name="isActive" ${area?.is_active !== false ? 'checked' : ''} /> Hiện trong danh sách tìm kiếm</label>
              <button type="submit" class="btn-admin-verify">Lưu khu vực</button>
            </div>
          </form>
        </article>
      `).join('')}
    </div>
  `;
}

function renderOwnerApplications() {
  const result = adminState.sections.ownerApplications;
  return `
    <div class="admin-cards-list">
      <label>Trạng thái đơn
        <select class="admin-input admin-input-sm" data-owner-application-filter>
          ${Object.entries({ ...applicationStatus, '': 'Tất cả' }).map(([status, label]) =>
            `<option value="${status}" ${ownerApplicationFilter === status ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </label>
      ${!result ? '<p role="status">Đang tải đơn đăng ký…</p>' : !result.ok ? '' : `
        ${result.data.applications.length ? result.data.applications.map((row) => `
          <article class="admin-item-card">
            <h3>${escapeHtml(row.restaurant_name)} · ${applicationStatus[row.status]}</h3>
            <p>${escapeHtml(row.owner_display_name)} · ${escapeHtml(row.phone)} · CCCD ${escapeHtml(row.id_number_masked)}</p>
            <p>Ngày gửi · ${escapeHtml(localDateInput(row.created_at).replace('T', ' '))}</p>
            ${row.reject_reason ? `<p>Lý do từ chối · ${escapeHtml(row.reject_reason)}</p>` : ''}
            ${renderApplicationDocuments(row.application_id, true)}
            ${row.status === 'PENDING' ? `
              <form class="admin-action-box" data-owner-review-form data-id="${escapeHtml(row.application_id)}">
                <label>Lý do từ chối
                  <textarea class="admin-input admin-input-sm" name="reason" maxlength="500"></textarea>
                </label>
                <div class="admin-action-row">
                  <button class="btn-admin-verify" type="submit" value="approve">Duyệt đơn</button>
                  <button class="btn-admin-danger" type="submit" value="reject">Từ chối</button>
                </div>
              </form>` : ''}
          </article>`).join('') : '<p>Không có đơn đăng ký ở trạng thái này.</p>'}
        <div class="admin-action-row">
          ${ownerApplicationOffset > 0 ? `<button type="button" class="btn-admin-secondary" data-owner-page="${Math.max(0, ownerApplicationOffset - 20)}">Trang trước</button>` : ''}
          ${result.data.next_offset !== null ? `<button type="button" class="btn-admin-secondary" data-owner-page="${result.data.next_offset}">Trang sau</button>` : ''}
        </div>`}
    </div>`;
}

function renderDashboard() {
  const { priceReports, contributions, auditEvents, restaurants, searchAreas } = adminState.sections;
  const pendingPriceCount = priceReports?.data?.filter((row) => row.moderation_status === 'PENDING').length ?? '—';
  const pendingContribCount = contributions?.data?.filter((row) => row.status === 'PENDING').length ?? '—';
  const published = restaurants?.data?.filter((row) => row.visibility_status === 'PUBLISHED');
  const verifiedCount = published?.filter((row) => row.verified).length;
  const panels = {
    'price-reports': [priceReports, renderPriceReportsSection],
    contributions: [contributions, renderContributionsSection],
    restaurants: [restaurants, renderRestaurantsSection],
    'search-areas': [searchAreas, renderSearchAreasSection],
    audit: [auditEvents, renderAuditSection]
  };
  const [section, renderSection] = panels[adminState.activeTab] ?? [];
  const errors = Object.values(adminState.sections).filter((item) => item && !item.ok).map((item) => item.error);

  return `
    <header class="admin-header">
      <div class="admin-header-inner">
        <div class="admin-header-left">
          <div>
            <div class="admin-header-title">Ăn Gì Đây · Trang Quản Trị Admin</div>
            <div class="admin-header-sub">Tách biệt hoàn toàn khỏi giao diện người dùng · Đồng bộ dữ liệu trực tiếp</div>
          </div>
        </div>

        <div class="admin-header-actions">
          <a href="./index.html" class="btn-admin-secondary">Trang người dùng</a>
          <button type="button" class="btn-admin-secondary" id="btnRefreshAdmin">Tải lại dữ liệu</button>
          <button type="button" class="btn-admin-danger" id="btnAdminLogout">Đăng xuất</button>
        </div>
      </div>
    </header>

    <main class="admin-container">
      ${errors.length ? `<div role="alert">${errors.map((error) => `<p>${escapeHtml(error)}</p>`).join('')}</div>` : ''}
      <section class="admin-stats-grid">
        <div class="admin-stat-card">
          <div class="admin-stat-label">Báo cáo giá chờ xử lý</div>
          <div class="admin-stat-value accent">${pendingPriceCount}</div>
          <div class="admin-stat-hint">Tổng ${priceReports?.data?.length ?? '—'} báo cáo (WRONG/MISSING)</div>
        </div>
        <div class="admin-stat-card">
          <div class="admin-stat-label">Đóng góp quán/menu chờ duyệt</div>
          <div class="admin-stat-value accent">${pendingContribCount}</div>
          <div class="admin-stat-hint">Tổng ${contributions?.data?.length ?? '—'} đóng góp cộng đồng</div>
        </div>
        <div class="admin-stat-card">
          <div class="admin-stat-label">Quán đã xác minh</div>
          <div class="admin-stat-value green">${published ? `${verifiedCount} / ${published.length}` : '—'}</div>
          <div class="admin-stat-hint">Chỉ có 2 trạng thái: Đã / Chưa xác minh</div>
        </div>
        <div class="admin-stat-card">
          <div class="admin-stat-label">Nhật ký kiểm duyệt</div>
          <div class="admin-stat-value">${auditEvents?.data?.length ?? '—'}</div>
          <div class="admin-stat-hint">Append-only AUDIT_EVENT</div>
        </div>
      </section>

      <nav class="admin-tabs-bar">
        <button type="button" class="admin-tab-btn ${adminState.activeTab === 'price-reports' ? 'active' : ''}" data-tab="price-reports">
          Báo cáo sai / thiếu giá
          <span class="tab-count-badge ${pendingPriceCount === 0 ? 'muted' : ''}">${pendingPriceCount}</span>
        </button>
        <button type="button" class="admin-tab-btn ${adminState.activeTab === 'contributions' ? 'active' : ''}" data-tab="contributions">
          Đóng góp & Báo cáo quán
          <span class="tab-count-badge ${pendingContribCount === 0 ? 'muted' : ''}">${pendingContribCount}</span>
        </button>
        <button type="button" class="admin-tab-btn ${adminState.activeTab === 'restaurants' ? 'active' : ''}" data-tab="restaurants">
          Quản lý quán ăn (${restaurants?.data?.length ?? '—'})
        </button>
        <button type="button" class="admin-tab-btn ${adminState.activeTab === 'owner-applications' ? 'active' : ''}" data-tab="owner-applications">
          Duyệt chủ quán
        </button>
        <button type="button" class="admin-tab-btn ${adminState.activeTab === 'search-areas' ? 'active' : ''}" data-tab="search-areas">
          Khu vực tìm kiếm (${searchAreas?.data?.length ?? '—'})
        </button>
        <button type="button" class="admin-tab-btn ${adminState.activeTab === 'audit' ? 'active' : ''}" data-tab="audit">
          Nhật ký kiểm duyệt (${auditEvents?.data?.length ?? '—'})
        </button>
      </nav>

      ${['price-reports', 'contributions'].includes(adminState.activeTab) ? renderQueueFilter() : ''}
      ${adminState.activeTab === 'owner-applications' ? renderOwnerApplications() :
        section?.ok ? renderSection(section.data) : !section ? '<p role="status">Đang tải dữ liệu…</p>' : ''}
    </main>
  `;
}

function renderApp() {
  const session = getAdminSession();
  if (!session.isAuthenticated) {
    rootEl.innerHTML = renderLoginScreen();
    return;
  }
  rootEl.innerHTML = renderDashboard();
}

let authVersion = 0;
let authPending = false;

let refreshVersion = 0;

async function loadOwnerApplications() {
  const actorId = getAdminSession().currentAdmin?.user_id;
  if (!actorId) return;
  const version = ++ownerApplicationVersion;
  const result = await listOwnerApplications({ admin: true, status: ownerApplicationFilter, offset: ownerApplicationOffset });
  if (version !== ownerApplicationVersion || getAdminSession().currentAdmin?.user_id !== actorId) return;
  adminState.sections.ownerApplications = result;
  if (adminState.activeTab === 'owner-applications') renderApp();
}

async function refreshAdminData() {
  const actorId = getAdminSession().currentAdmin?.user_id;
  if (!actorId) return;
  const version = ++refreshVersion;
  const [queue, restaurants, areas] = await Promise.all([
    fetchAdminModerationData(adminState.moderationScope), fetchRestaurantList({ admin: true }), fetchAdminSearchAreas()
  ]);
  if (version !== refreshVersion || getAdminSession().currentAdmin?.user_id !== actorId) return;
  adminState.sections = {
    ownerApplications: adminState.sections.ownerApplications,
    ...queue, restaurants,
    searchAreas: areas.ok ? { ok: true, data: areas.data.areas } : areas
  };
  renderApp();
  if (adminState.activeTab === 'owner-applications') void loadOwnerApplications();
}

async function loadAdminMenu(id) {
  const actorId = getAdminSession().currentAdmin?.user_id;
  const result = await fetchAdminRestaurant(id);
  if (actorId === getAdminSession().currentAdmin?.user_id && adminState.openRestaurant === id) {
    adminState.menu = result;
    renderApp();
  }
}

async function restoreAdminSession() {
  const version = authVersion;
  const result = await requestAuth('current', { portal: 'admin' });
  if (version !== authVersion) return;
  if (!result.ok) {
    if (getAdminSession().isAuthenticated) showToast(result.error, 'error');
    else {
      adminState.loginError = result.error;
      renderApp();
    }
    return;
  }
  const previous = getAdminSession().currentAdmin?.user_id;
  setAuthSession('admin', result.data);
  if (previous !== getAdminSession().currentAdmin?.user_id) {
    adminState.sections = {};
    adminState.openRestaurant = null;
    adminState.menu = null;
    adminState.loginError = '';
    renderApp();
  }
  if (result.data) void refreshAdminData();
}

// Delegated Events
rootEl.addEventListener('click', async (e) => {
  const documentButton = e.target.closest('[data-owner-document-toggle]');
  if (documentButton) return toggleApplicationDocument(documentButton);
  const page = e.target.closest('[data-owner-page]');
  if (page) {
    ownerApplicationOffset = Number(page.dataset.ownerPage);
    return void loadOwnerApplications();
  }
  const reopen = e.target.closest('[data-admin-reopen]');
  if (reopen) {
    const result = await setAdminRestaurantVisibility(reopen.dataset.adminReopen, 'PUBLISHED', getAdminSession().currentAdmin?.user_id);
    if (!result.ok) return showToast(result.error, 'error');
    if (adminState.openRestaurant === reopen.dataset.adminReopen) void loadAdminMenu(reopen.dataset.adminReopen);
    showToast('Đã mở lại quán.', 'success');
    return void refreshAdminData();
  }
  const logout = e.target.closest('#btnAdminLogout');
  if (logout) {
    if (authPending) return;
    authPending = true;
    authVersion++;
    logout.disabled = true;
    const result = await requestAuth('logout', { portal: 'admin' });
    authPending = false;
    logout.disabled = false;
    if (!result.ok) return showToast(result.error, 'error');
    setAuthSession('admin', null);
    adminState.sections = {};
    adminState.openRestaurant = null;
    adminState.menu = null;
    adminState.loginError = '';
    renderApp();
    showToast('Đã đăng xuất khỏi trang Admin.', 'info');
    return;
  }

  if (e.target.closest('#btnRefreshAdmin')) {
    void refreshAdminData();
    if (adminState.openRestaurant) void loadAdminMenu(adminState.openRestaurant);
    return;
  }

  const menuButton = e.target.closest('[data-action="admin-menu"]');
  if (menuButton) {
    const id = menuButton.dataset.id;
    adminState.openRestaurant = adminState.openRestaurant === id ? null : id;
    adminState.menu = null;
    renderApp();
    if (adminState.openRestaurant) void loadAdminMenu(id);
    return;
  }

  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn) {
    adminState.activeTab = tabBtn.getAttribute('data-tab');
    renderApp();
    if (adminState.activeTab === 'owner-applications') void loadOwnerApplications();
    return;
  }

  const filterPill = e.target.closest('[data-filter-key]');
  if (filterPill) {
    const key = filterPill.getAttribute('data-filter-key');
    adminState[key] = filterPill.getAttribute('data-filter-val');
    renderApp();
    return;
  }

  const clearReportPriceBtn = e.target.closest('[data-action="clear-report-price"]');
  if (clearReportPriceBtn) {
    const reportId = clearReportPriceBtn.getAttribute('data-report-id');
    const form = clearReportPriceBtn.closest('form');
    const reviewNote = form ? new FormData(form).get('reviewNote') : '';
    const res = await verifyPriceReportApi(reportId, null, { reviewNote, clearToNoPrice: true });
    if (!res.ok) return showToast(res.error, 'error');
    await refreshAdminData();
    showToast('Đã gỡ giá sai về No price (lịch sử giá vẫn được bảo toàn).', 'success');
    renderApp();
    return;
  }

  const rejectPriceBtn = e.target.closest('[data-action="reject-price-report"]');
  if (rejectPriceBtn) {
    const reportId = rejectPriceBtn.getAttribute('data-report-id');
    const form = rejectPriceBtn.closest('form');
    const reviewNote = form ? new FormData(form).get('reviewNote') : '';
    const finalNote = reviewNote || 'Bằng chứng chưa đủ tin cậy';
    const res = await rejectPriceReportApi(reportId, finalNote);
    if (!res.ok) return showToast(res.error, 'error');
    await refreshAdminData();
    showToast('Đã từ chối báo cáo giá.', 'success');
    renderApp();
    return;
  }

  const rejectContribBtn = e.target.closest('[data-action="reject-contrib"]');
  if (rejectContribBtn) {
    const contribId = rejectContribBtn.getAttribute('data-contrib-id');
    const form = rejectContribBtn.closest('form');
    const reviewNote = form ? new FormData(form).get('reviewNote') : '';
    const opts = { decision: 'REJECTED', reviewNote: reviewNote || 'Thông tin chưa đủ cơ sở xác thực' };
    const res = await reviewContributionApi(contribId, opts);
    if (!res.ok) return showToast(res.error, 'error');
    await refreshAdminData();
    showToast('Đã từ chối đóng góp.', 'success');
    renderApp();
    return;
  }

  const toggleVerifiedBtn = e.target.closest('[data-action="toggle-rest-verified"]');
  if (toggleVerifiedBtn) {
    const restId = toggleVerifiedBtn.getAttribute('data-id');
    const nextVerified = toggleVerifiedBtn.getAttribute('data-next-verified') === 'true';
    const res = await setRestaurantVerified(restId, nextVerified, getAdminSession().currentAdmin?.user_id);
    if (!res.ok) return showToast(res.error, 'error');
    showToast(
      nextVerified ? 'Đã chuyển quán sang trạng thái Đã xác minh.' : 'Đã chuyển quán sang Chưa xác minh.',
      'success'
    );
    await refreshAdminData();
    return;
  }

  const clearMenuPriceBtn = e.target.closest('[data-action="clear-menu-price"]');
  if (clearMenuPriceBtn) {
    const itemId = clearMenuPriceBtn.getAttribute('data-item-id');
    const res = await withdrawMenuPrice(itemId, getAdminSession().currentAdmin?.user_id);
    if (!res.ok) return showToast(res.error, 'error');
    const openRestaurant = adminState.openRestaurant;
    await refreshAdminData();
    if (openRestaurant) await loadAdminMenu(openRestaurant);
    showToast('Đã gỡ giá món về No price.', 'success');
  }
});

rootEl.addEventListener('change', (e) => {
  if (e.target.matches('[data-moderation-scope]')) {
    adminState.moderationScope = e.target.value;
    return void refreshAdminData();
  }
  if (!e.target.matches('[data-owner-application-filter]')) return;
  ownerApplicationFilter = e.target.value;
  ownerApplicationOffset = 0;
  delete adminState.sections.ownerApplications;
  renderApp();
  void loadOwnerApplications();
});

rootEl.addEventListener('submit', async (e) => {
  const ownerReview = e.target.closest('[data-owner-review-form]');
  if (ownerReview) {
    e.preventDefault();
    const button = e.submitter;
    if (!button) return;
    const reason = new FormData(ownerReview).get('reason').trim();
    if (button.value === 'reject' && !reason) return showToast('Nhập lý do từ chối đơn.', 'error');
    if (!window.confirm(button.value === 'approve' ? 'Duyệt đơn và trao quyền chủ quán?' : 'Từ chối đơn đăng ký này?')) return;
    for (const action of ownerReview.querySelectorAll('button')) action.disabled = true;
    try {
      const result = await reviewOwnerApplication(ownerReview.dataset.id, button.value,
        button.value === 'reject' ? { reject_reason: reason } : {});
      if (!result.ok) return showToast(result.error, 'error');
      await loadOwnerApplications();
      showToast(button.value === 'approve' ? 'Đã duyệt đơn.' : 'Đã từ chối đơn.', 'success');
    } finally {
      for (const action of ownerReview.querySelectorAll('button')) action.disabled = false;
    }
    return;
  }
  const loginForm = e.target.closest('#adminLoginForm');
  if (loginForm) {
    e.preventDefault();
    if (authPending) return;
    const fd = new FormData(loginForm);
    const button = loginForm.querySelector('button[type="submit"]');
    authPending = true;
    authVersion++;
    button.disabled = true;
    const res = await requestAuth('login', {
      portal: 'admin',
      body: { email: fd.get('email'), password: fd.get('password') }
    });
    authPending = false;
    button.disabled = false;
    if (!res.ok) {
      adminState.loginError = res.error;
      renderApp();
      return;
    }
    setAuthSession('admin', res.data);
    adminState.loginError = '';
    renderApp();
    void refreshAdminData();
    showToast(`Chào mừng ${res.data.user.display_name}!`, 'success');
    renderApp();
    return;
  }

  const searchAreaForm = e.target.closest('[data-search-area-form]');
  if (searchAreaForm) {
    e.preventDefault();
    const fd = new FormData(searchAreaForm);
    const areaId = searchAreaForm.dataset.areaId || null;
    const location = getSelectedLocation(searchAreaForm);
    const previous = adminState.sections.searchAreas?.data?.find((area) => area.area_id === areaId);
    if (previous && fd.get('anchorAddress').trim() !== previous.anchor_address &&
        !location && !fd.get('anchorLatitude') && !fd.get('anchorLongitude')) {
      return showToast('Chọn địa chỉ Goong hoặc nhập tọa độ mới khi đổi địa chỉ mốc.', 'error');
    }
    const res = await saveSearchArea({
      areaId,
      name: fd.get('areaName'),
      shortLabel: fd.get('shortLabel'),
      address: fd.get('anchorAddress'),
      displayOrder: fd.get('displayOrder'),
      active: fd.has('isActive'),
      latitude: fd.get('anchorLatitude'),
      longitude: fd.get('anchorLongitude'),
      location
    });
    if (!res.ok) return showToast(res.error, 'error');
    await refreshAdminData();
    showToast('Đã lưu khu vực tìm kiếm.', 'success');
    return;
  }

  const operationsForm = e.target.closest('[data-operational-form]');
  if (operationsForm) {
    e.preventDefault();
    const fd = new FormData(operationsForm);
    let hours;
    try { hours = readHoursInputs(fd); }
    catch (error) { return showToast(error.message, 'error'); }
    const closedUntil = fd.get('closedUntil');
    const button = operationsForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const id = operationsForm.dataset.restaurantId;
      const result = await saveRestaurantOperationalInfo(id, {
        owner_display_name: fd.get('ownerDisplayName').trim() || null,
        has_parking: fd.get('hasParking') ? fd.get('hasParking') === 'true' : null,
        capacity: fd.get('capacity') === '' ? null : Number(fd.get('capacity')),
        temp_closed_until: closedUntil ? `${closedUntil}+07:00` : null,
        temp_closed_reason: fd.get('closedReason').trim() || null,
        hours
      });
      if (!result.ok) return showToast(result.error, 'error');
      if (adminState.openRestaurant === id) adminState.menu = result;
      await refreshAdminData();
      showToast('Đã lưu thông tin vận hành.', 'success');
    } finally {
      button.disabled = false;
    }
    return;
  }

  const verifyPriceForm = e.target.closest('.admin-verify-price-form');
  if (verifyPriceForm) {
    e.preventDefault();
    const reportId = verifyPriceForm.getAttribute('data-report-id');
    const fd = new FormData(verifyPriceForm);
    const vp = fd.get('verifiedPrice');
    const opts = { reviewNote: fd.get('reviewNote') };
    const res = await verifyPriceReportApi(reportId, vp, opts);
    if (!res.ok) return showToast(res.error, 'error');
    await refreshAdminData();
    showToast('Đã xác minh & cập nhật đúng giá tiền hiển thị.', 'success');
    renderApp();
    return;
  }

  const approveContribForm = e.target.closest('.admin-approve-contrib-form');
  if (approveContribForm) {
    e.preventDefault();
    const contribId = approveContribForm.getAttribute('data-contrib-id');
    const fd = new FormData(approveContribForm);
    const editedData = {};
    if (fd.has('editName')) editedData.name = fd.get('editName');
    if (fd.has('editAddress')) editedData.address = fd.get('editAddress');
    const location = getSelectedLocation(approveContribForm);
    if (location) editedData.location = location;
    if (fd.get('editLatitude')) editedData.latitude = fd.get('editLatitude');
    if (fd.get('editLongitude')) editedData.longitude = fd.get('editLongitude');
    if (fd.has('editDishName')) editedData.dishName = fd.get('editDishName');
    if (fd.has('editDishPrice')) editedData.dishPrice = fd.get('editDishPrice');

    const opts = {
      decision: 'APPROVED',
      reviewNote: fd.get('reviewNote') || 'Admin đã xác minh & cập nhật hiển thị',
      editedData
    };
    const res = await reviewContributionApi(contribId, opts);
    if (!res.ok) return showToast(res.error, 'error');
    await refreshAdminData();
    showToast('Đã xác minh, chỉnh sửa và áp dụng hiển thị.', 'success');
    renderApp();
  }
});

bindAddressLookup(rootEl);
renderApp();
void restoreAdminSession();
window.addEventListener('focus', () => {
  if (!authPending) void restoreAdminSession();
});
