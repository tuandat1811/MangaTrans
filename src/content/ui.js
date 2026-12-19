// On-page UI (hover button, per-image status badges, toasts) inside a closed shadow root so
// the site's CSS cannot affect it and ours cannot leak into the site.

const CSS = `
:host { all: initial; }
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
  font: 600 13px/1.2 "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif; }
.btn { position: fixed; pointer-events: auto; display: none; align-items: center; gap: 6px;
  padding: 7px 12px; border: 0; border-radius: 999px; cursor: pointer; color: #fff;
  background: rgba(20, 20, 24, 0.86); box-shadow: 0 2px 10px rgba(0,0,0,.35);
  backdrop-filter: blur(6px); white-space: nowrap; font: inherit; transition: background .15s; }
.btn:hover { background: #e8436b; }
.btn.show { display: inline-flex; }
.badge { position: fixed; pointer-events: none; padding: 6px 10px; border-radius: 8px; color: #fff;
  background: rgba(20, 20, 24, 0.82); box-shadow: 0 2px 8px rgba(0,0,0,.3); max-width: 320px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.badge.error { background: rgba(190, 30, 45, 0.92); pointer-events: auto; cursor: pointer; }
.badge .spin { display: inline-block; width: 10px; height: 10px; margin-right: 6px; vertical-align: -1px;
  border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; border-radius: 50%;
  animation: spin .8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.toasts { position: fixed; right: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 8px;
  align-items: flex-end; }
.toast { pointer-events: auto; max-width: 380px; padding: 10px 14px; border-radius: 10px; color: #fff;
  background: rgba(20, 20, 24, 0.92); box-shadow: 0 4px 16px rgba(0,0,0,.35); font-weight: 500;
  line-height: 1.4; animation: in .2s ease-out; }
.toast.error { background: rgba(190, 30, 45, 0.95); }
.toast b { font-weight: 700; }
@keyframes in { from { opacity: 0; transform: translateY(8px); } }
.hidden { visibility: hidden !important; }
`;

export function createUi({ onButtonClick, onBadgeClick }) {
  const host = document.createElement('mangatrans-ui');
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>${CSS}</style><div class="layer"><button class="btn" type="button"></button><div class="toasts"></div></div>`;
  const layer = root.querySelector('.layer');
  const btn = root.querySelector('.btn');
  const toasts = root.querySelector('.toasts');
  (document.body ?? document.documentElement).appendChild(host);

  let current = null; // image the button belongs to
  let hideTimer = null;
  let overButton = false;
  const badges = new Map(); // img -> element

  btn.addEventListener('mouseenter', () => (overButton = true));
  btn.addEventListener('mouseleave', () => {
    overButton = false;
    maybeHideButton();
  });
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (current) onButtonClick(current);
  });

  function buttonLabel(st) {
    switch (st.status) {
      case 'loading':
        return st.progress?.total > 1 ? `⏳ Đang dịch ${st.progress.done}/${st.progress.total}` : '⏳ Đang dịch…';
      case 'done':
        return st.showing === 'translated' ? '👁 Xem ảnh gốc' : '🍓 Xem bản dịch';
      case 'error':
        return '⚠ Thử lại';
      default:
        return '🍓 Dịch';
    }
  }

  function placeButton() {
    if (!current) return;
    const r = current.getBoundingClientRect();
    const visible = r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    if (!visible || !current.isConnected) {
      hideButton();
      return;
    }
    const top = Math.min(Math.max(r.top + 10, 10), r.bottom - 44);
    btn.style.top = `${Math.max(top, 10)}px`;
    btn.style.left = `${Math.max(10, Math.min(r.right, innerWidth) - btn.offsetWidth - 10)}px`;
  }

  function showButton(img, st) {
    clearTimeout(hideTimer);
    current = img;
    btn.textContent = buttonLabel(st);
    btn.classList.add('show');
    placeButton();
  }

  function hideButton() {
    btn.classList.remove('show');
    current = null;
  }

  function maybeHideButton() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!overButton) hideButton();
    }, 450);
  }

  function placeBadges() {
    for (const [img, el] of badges) {
      if (!img.isConnected) {
        el.remove();
        badges.delete(img);
        continue;
      }
      const r = img.getBoundingClientRect();
      const visible = r.bottom > 30 && r.top < innerHeight - 30;
      el.style.display = visible ? '' : 'none';
      el.style.top = `${Math.max(r.top + 10, 10)}px`;
      el.style.left = `${Math.max(r.left + 10, 10)}px`;
    }
  }

  function refresh(img, st) {
    if (img === current) {
      btn.textContent = buttonLabel(st);
      placeButton();
    }
    let el = badges.get(img);
    if (st.status === 'loading' || st.status === 'error') {
      if (!el) {
        el = document.createElement('div');
        el.addEventListener('click', () => onBadgeClick(img));
        layer.appendChild(el);
        badges.set(img, el);
      }
      if (st.status === 'loading') {
        el.className = 'badge';
        const p = st.progress?.total > 1 ? ` ${st.progress.done}/${st.progress.total}` : '';
        el.innerHTML = `<span class="spin"></span>`;
        el.append(`Đang dịch${p}…`);
      } else {
        el.className = 'badge error';
        el.textContent = '⚠ Lỗi — bấm để thử lại';
        el.title = st.error ?? '';
      }
      placeBadges();
    } else if (el) {
      el.remove();
      badges.delete(img);
    }
  }

  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      placeButton();
      placeBadges();
    });
  };
  document.addEventListener('scroll', schedule, { passive: true, capture: true });
  window.addEventListener('resize', schedule, { passive: true });

  function toast(message, kind = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    const title = document.createElement('b');
    title.textContent = 'MangaTrans: ';
    el.append(title, message);
    el.addEventListener('click', () => el.remove());
    toasts.appendChild(el);
    setTimeout(() => el.remove(), kind === 'error' ? 9000 : 4500);
  }

  return {
    showButton,
    hideButton,
    maybeHideButton,
    refresh,
    toast,
    isOwnElement: (el) => el === host,
    destroy: () => host.remove(),
    hideAll: () => layer.classList.add('hidden'),
    showAll: () => layer.classList.remove('hidden'),
  };
}
