import { confirmVisit, endVisit, readMyVisit, readVisitCount } from '../api/visits.js';

export const visitCountLabel = (count) => `Hiện có ${count} người có ý định ăn quán này`;
const POLL_MS = 25_000;

export function mountVisitControls({ host, badge, place, user, isCurrent, signIn, updatePlaceCount }) {
  host.className = 'visit-actions';
  badge.className = 'directions-summary';
  badge.setAttribute('aria-live', 'polite');
  host.innerHTML = `
    <div class="visit-buttons">
      <label>Thời gian ăn
        <select aria-label="Thời gian ăn">
          <option value="15">15 phút</option><option value="30" selected>30 phút</option>
          <option value="45">45 phút</option><option value="60">60 phút</option>
        </select>
      </label>
      <button type="button" class="btn-cta-primary" data-confirm-visit>Xác nhận sẽ ăn</button>
      <button type="button" class="owner-secondary-button" data-cancel-visit hidden>Hủy</button>
    </div>
    <p role="status" class="directions-summary" data-visit-message></p>`;
  const select = host.querySelector('select');
  const label = host.querySelector('label');
  const button = host.querySelector('[data-confirm-visit]');
  const cancel = host.querySelector('[data-cancel-visit]');
  const message = host.querySelector('[data-visit-message]');
  let active = null;
  let mineVisit = null;
  let ready = false;
  let canConfirm = false;
  let busy = false;
  let timer;
  let revision = 0;
  const controller = new AbortController();
  const current = () => !controller.signal.aborted && isCurrent();

  function showCount(count, restaurantId = place.restaurant_id) {
    const text = visitCountLabel(count);
    if (restaurantId === place.restaurant_id) {
      place.visitIntentCount = count;
      badge.textContent = text;
    }
    updatePlaceCount(restaurantId, count);
    for (const node of document.querySelectorAll('[data-visit-count]')) {
      if (node.dataset.visitCount === restaurantId) node.textContent = text;
    }
  }

  function paint() {
    label.hidden = !user || Boolean(active) || !canConfirm;
    cancel.hidden = !active;
    cancel.disabled = busy;
    button.disabled = busy || Boolean(user && (!ready || (!active && !canConfirm)));
    button.textContent = !user ? 'Đăng nhập để xác nhận' : active ? 'Đã hoàn thành bữa ăn' : 'Xác nhận sẽ ăn';
  }

  async function refresh(error = '', quiet = false) {
    if (!current()) return;
    clearTimeout(timer);
    const version = ++revision;
    if (!quiet) {
      ready = false;
      paint();
    }
    const { signal } = controller;
    const [count, mine] = await Promise.all([readVisitCount(place.restaurant_id, signal), user ? readMyVisit(signal) : null]);
    if (version !== revision || !current()) return;
    if (count.ok) showCount(count.data.count);
    mineVisit = mine?.data ?? null;
    active = mineVisit?.restaurant_id === place.restaurant_id ? mineVisit : null;
    canConfirm = count.ok && count.data.can_confirm;
    ready = count.ok && (!user || mine?.ok);
    message.textContent = error || (!ready && (count.error || mine?.error)) ||
      (user && !active && !canConfirm ? 'Quán cần đang mở cửa và có lịch hoạt động để xác nhận.' : '');
    paint();
    const remaining = active ? Date.parse(active.expires_at) - Date.now() : 0;
    const delay = remaining > 0 ? Math.min(POLL_MS, remaining + 200) : POLL_MS;
    timer = setTimeout(() => void refresh('', true), delay);
  }

  async function change(action) {
    if (busy || !current()) return;
    if (!user) return signIn();
    busy = true;
    clearTimeout(timer);
    revision++;
    paint();
    try {
      const previousId = mineVisit?.restaurant_id;
      const result = active ? await endVisit(active.intent_id, action)
        : await confirmVisit(place.restaurant_id, Number(place.travelMinutes) || 0, Number(select.value));
      await refresh(result.ok ? '' : result.error);
      if (result.ok && current() && previousId && previousId !== place.restaurant_id) {
        const previous = await readVisitCount(previousId, controller.signal);
        if (previous.ok && current()) showCount(previous.data.count, previousId);
      }
    } finally {
      busy = false;
      if (current()) paint();
    }
  }

  button.addEventListener('click', () => void change('complete'));
  cancel.addEventListener('click', () => void change('cancel'));
  showCount(place.visitIntentCount ?? 0);
  void refresh();
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}
