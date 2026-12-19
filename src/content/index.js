// MangaTrans content script: finds comic images, asks the service worker to translate them,
// redraws them and swaps them in place. Hover button, auto mode and popup commands live here.
import { DEFAULTS, RENDER_KEYS, TRANSLATE_KEYS } from '../shared/settings.js';
import { renderTranslated } from './render.js';
import { createUi } from './ui.js';

const MAX_LOSSLESS_DATA_URL = 12 * 1024 * 1024; // characters; above this send WebP instead of PNG

// False once the extension has been reloaded or updated: this copy of the script is orphaned.
const alive = () => {
  try {
    return !!chrome.runtime?.id;
  } catch {
    return false;
  }
};

// The script can be injected twice (manifest + popup/install). Skip only if a live copy runs;
// an orphaned copy from before an update must not block the new one.
if (!window.__mangaTransAlive?.()) {
  window.__mangaTransAlive = alive;
  main();
}

function main() {
  let settings = { ...DEFAULTS };
  const isTop = window === window.top;

  /** @type {WeakMap<HTMLImageElement, any>} */
  const states = new WeakMap();
  const tracked = new Set(); // images with a non-idle state, for popup counts / toggling
  const ui = createUi({ onButtonClick: handleButtonClick, onBadgeClick: (img) => translateImg(img) });

  chrome.storage.sync.get(DEFAULTS).then((s) => {
    settings = s;
    applyAutoMode();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const [k, { newValue }] of Object.entries(changes)) settings[k] = newValue;
    if (Object.keys(changes).some((k) => RENDER_KEYS.includes(k))) rerenderAll();
    if (Object.keys(changes).some((k) => TRANSLATE_KEYS.includes(k))) resetAll();
    if ('autoSites' in changes) applyAutoMode();
    if ('showHoverButton' in changes && !settings.showHoverButton) ui.hideButton();
  });

  // -------------------------------------------------------------------------
  // State

  function getState(img) {
    let st = states.get(img);
    if (!st) {
      st = { status: 'idle', showing: 'original' };
      states.set(img, st);
    }
    return st;
  }

  function isCandidate(img) {
    if (!(img instanceof HTMLImageElement) || !img.isConnected) return false;
    const st = states.get(img);
    if (st && st.status !== 'idle') return true;
    if (!img.complete || img.naturalWidth === 0) return false;
    const rect = img.getBoundingClientRect();
    return (
      img.naturalWidth >= settings.minImageWidth &&
      img.naturalHeight >= 150 &&
      rect.width >= 150 &&
      rect.height >= 100
    );
  }

  function originalSrc(img) {
    const st = getState(img);
    return st.original?.src ?? (img.currentSrc || img.src);
  }

  // -------------------------------------------------------------------------
  // Swapping translated / original pixels

  const pictureSources = (img) =>
    img.parentElement?.tagName === 'PICTURE' ? [...img.parentElement.querySelectorAll('source')] : [];

  function withMutationGuard(st, fn) {
    st.applying = true;
    fn();
    queueMicrotask(() => (st.applying = false));
  }

  function showTranslated(img) {
    const st = getState(img);
    if (!st.translatedUrl) return;
    if (!st.original) {
      st.original = {
        src: img.currentSrc || img.src,
        rawSrc: img.getAttribute('src'),
        srcset: img.getAttribute('srcset'),
        sources: pictureSources(img).map((s) => [s, s.getAttribute('srcset')]),
      };
    }
    withMutationGuard(st, () => {
      img.removeAttribute('srcset');
      for (const [s] of st.original.sources) s.removeAttribute('srcset');
      img.src = st.translatedUrl;
    });
    if (st.translatedUrl.startsWith('blob:')) {
      // Some sites' Content-Security-Policy blocks blob: images; fall back to a data: URL.
      img.addEventListener(
        'error',
        async () => {
          if (st.showing !== 'translated' || img.src !== st.translatedUrl || !st.translatedBlob) return;
          const dataUrl = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.readAsDataURL(st.translatedBlob);
          });
          URL.revokeObjectURL(st.translatedUrl);
          st.translatedUrl = dataUrl;
          showTranslated(img);
        },
        { once: true },
      );
    }
    st.showing = 'translated';
    watch(img);
    ui.refresh(img, st);
  }

  function showOriginal(img) {
    const st = getState(img);
    if (!st.original) return;
    withMutationGuard(st, () => {
      if (st.original.rawSrc !== null) img.setAttribute('src', st.original.rawSrc);
      else img.src = st.original.src;
      if (st.original.srcset !== null) img.setAttribute('srcset', st.original.srcset);
      for (const [s, v] of st.original.sources) if (v !== null) s.setAttribute('srcset', v);
    });
    st.showing = 'original';
    ui.refresh(img, st);
  }

  function toggle(img) {
    const st = getState(img);
    if (st.status !== 'done') return;
    if (st.showing === 'translated') showOriginal(img);
    else showTranslated(img);
  }

  // If the page swaps the image (lazy loading, SPA navigation, reader preloading), react.
  const attrObserver = new MutationObserver((records) => {
    for (const rec of records) {
      const img = rec.target;
      const st = states.get(img);
      if (!st || st.applying) continue;
      // Read the attributes: currentSrc only updates once the browser has processed the change.
      const src = img.getAttribute('src');
      const srcset = img.getAttribute('srcset');
      const changed = img.src !== st.translatedUrl || srcset !== null;
      if (st.showing === 'translated' && changed) {
        const same =
          (src !== null && (src === st.original?.rawSrc || img.src === st.original?.src)) ||
          (srcset !== null && srcset === st.original?.srcset);
        if (same) {
          // Lazy loader re-applied the same picture: put our translation back.
          showTranslated(img);
        } else {
          // A different picture now: forget the old translation.
          resetImage(img);
          if (autoEnabled()) queueWhenVisible(img);
        }
      }
    }
  });
  const watched = new WeakSet();
  function watch(img) {
    if (watched.has(img)) return;
    watched.add(img);
    attrObserver.observe(img, { attributes: true, attributeFilter: ['src', 'srcset'] });
  }

  function resetImage(img) {
    const st = states.get(img);
    if (!st) return;
    revoke(st.translatedUrl);
    states.delete(img);
    tracked.delete(img);
    ui.refresh(img, getState(img));
  }

  function resetAll() {
    for (const img of [...tracked]) {
      const st = states.get(img);
      if (st?.status === 'loading') continue;
      if (st?.showing === 'translated') showOriginal(img);
      resetImage(img);
    }
    if (autoEnabled()) scanForAuto();
  }

  async function rerenderAll() {
    for (const img of [...tracked]) {
      const st = states.get(img);
      if (st?.status !== 'done') continue;
      const old = st.translatedUrl;
      await renderInto(st);
      if (st.showing === 'translated') showTranslated(img);
      revoke(old);
    }
  }

  // -------------------------------------------------------------------------
  // Translation flow

  function send(message) {
    return chrome.runtime.sendMessage(message).catch((e) => ({
      ok: false,
      code: 'EXTENSION',
      message: /context invalidated/i.test(String(e))
        ? 'Extension vừa được cập nhật — hãy tải lại trang.'
        : String(e?.message ?? e),
    }));
  }

  function canvasExtract(img) {
    try {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      const png = c.toDataURL('image/png'); // throws if the canvas is tainted (cross-origin)
      // Very long strips make huge PNGs that can exceed the extension message size limit.
      return png.length > MAX_LOSSLESS_DATA_URL ? c.toDataURL('image/webp', 0.92) : png;
    } catch {
      return null;
    }
  }

  function fullyVisible(img) {
    const r = img.getBoundingClientRect();
    return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
  }

  async function renderInto(st) {
    const blob = await renderTranslated(st.sourceDataUrl, st.regions, settings);
    st.translatedBlob = blob;
    st.translatedUrl = URL.createObjectURL(blob);
  }

  function revoke(url) {
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
  }

  async function translateImg(img) {
    const st = getState(img);
    if (st.status === 'loading') return;
    if (st.status === 'done') {
      showTranslated(img);
      return;
    }
    tracked.add(img);
    st.status = 'loading';
    st.progress = null;
    st.error = null;
    st.jobId = Math.random().toString(36).slice(2);
    jobs.set(st.jobId, img);
    ui.refresh(img, st);

    const startSrc = img.currentSrc || img.src;
    try {
      const base = { type: 'mt:translate', jobId: st.jobId, src: originalSrc(img), pageUrl: location.href };
      let sourceDataUrl = null;
      let resp = await send(base);

      if (!resp?.ok && resp?.code === 'NEED_PIXELS') {
        // The service worker could not download it; try reading the pixels ourselves.
        sourceDataUrl = canvasExtract(img);
        if (sourceDataUrl) {
          resp = await send({ ...base, dataUrl: sourceDataUrl });
        } else if (isTop && fullyVisible(img)) {
          const r = img.getBoundingClientRect();
          ui.hideAll(); // keep our own UI out of the screenshot
          await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
          resp = await send({
            ...base,
            capture: { rect: { left: r.left, top: r.top, width: r.width, height: r.height }, viewportWidth: innerWidth },
          });
          ui.showAll();
        } else {
          throw new Error('Trang chặn tải ảnh này. Hãy cuộn để ảnh hiện trọn trong màn hình rồi bấm dịch lại.');
        }
      }
      if (!resp?.ok) throw new Error(resp?.message || 'Lỗi không xác định.');

      if (states.get(img) !== st || (img.currentSrc || img.src) !== startSrc) {
        // The page put another picture in this element meanwhile: this result is not for it.
        if (states.get(img) === st) {
          states.delete(img);
          tracked.delete(img);
          ui.refresh(img, getState(img));
          if (autoEnabled()) queueWhenVisible(img);
        }
        return;
      }

      st.sourceDataUrl = resp.imageDataUrl ?? sourceDataUrl;
      st.regions = resp.regions;
      await renderInto(st);
      st.status = 'done';
      if (resp.regions.length === 0) ui.toast('Không tìm thấy chữ cần dịch trong ảnh này.');
      showTranslated(img);
    } catch (e) {
      st.status = 'error';
      st.error = e?.message ?? String(e);
      ui.toast(st.error, 'error');
      ui.refresh(img, st);
    } finally {
      jobs.delete(st.jobId);
    }
  }

  const jobs = new Map();
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    switch (msg?.type) {
      case 'mt:progress': {
        const img = jobs.get(msg.jobId);
        if (img) {
          const st = getState(img);
          st.progress = { done: msg.done, total: msg.total };
          ui.refresh(img, st);
        }
        return false;
      }
      case 'mt:translate-src': {
        const img = [...document.images].find((i) => i.currentSrc === msg.src || i.src === msg.src || states.get(i)?.original?.src === msg.src);
        if (img) translateImg(img);
        return false;
      }
      case 'mt:translate-all':
        translateAll();
        return false;
      case 'mt:toggle-all':
        toggleAll(msg.show);
        return false;
      case 'mt:status':
        sendResponse(status());
        return false;
      default:
        return false;
    }
  });

  function candidates() {
    return [...document.images].filter(isCandidate);
  }

  async function translateAll() {
    const list = candidates().filter((i) => getState(i).status !== 'done' && getState(i).status !== 'loading');
    if (list.length === 0) {
      if (isTop) ui.toast('Không có ảnh truyện mới nào để dịch trên trang này.');
      return;
    }
    // A few images at a time so OCR and the free engines are not flooded.
    let next = 0;
    const worker = async () => {
      while (next < list.length) await translateImg(list[next++]);
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  function toggleAll(show) {
    const done = [...tracked].filter((i) => getState(i).status === 'done');
    if (show === undefined) show = done.some((i) => getState(i).showing === 'translated') ? 'original' : 'translated';
    for (const img of done) (show === 'original' ? showOriginal : showTranslated)(img);
  }

  function status() {
    const all = [...tracked].map((i) => getState(i));
    return {
      candidates: candidates().length,
      done: all.filter((s) => s.status === 'done').length,
      loading: all.filter((s) => s.status === 'loading').length,
      errors: all.filter((s) => s.status === 'error').length,
      showingOriginal: all.some((s) => s.status === 'done' && s.showing === 'original'),
      auto: autoEnabled(),
      host: location.hostname,
    };
  }

  // -------------------------------------------------------------------------
  // Hover button

  function handleButtonClick(img) {
    const st = getState(img);
    if (st.status === 'done') toggle(img);
    else translateImg(img);
  }

  let lastMove = 0;
  document.addEventListener(
    'mousemove',
    function onMove(e) {
      if (!alive()) {
        // Orphaned after an extension update: remove our UI so only the new copy shows a button.
        document.removeEventListener('mousemove', onMove, { capture: true });
        ui.destroy();
        return;
      }
      if (!settings.showHoverButton) return;
      const now = performance.now();
      if (now - lastMove < 80) return;
      lastMove = now;
      if (ui.isOwnElement(e.target)) return;
      // Readers often lay transparent elements over the picture, so look under the cursor.
      const img = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.tagName === 'IMG' && isCandidate(el));
      if (img) ui.showButton(img, getState(img));
      else ui.maybeHideButton();
    },
    { passive: true, capture: true },
  );

  // -------------------------------------------------------------------------
  // Auto mode: translate images as they approach the viewport.

  function autoEnabled() {
    return (settings.autoSites || []).includes(location.hostname);
  }

  let io = null;
  let domObserver = null;

  function queueWhenVisible(img) {
    io?.observe(img);
  }

  function scanForAuto() {
    for (const img of document.images) if (isCandidate(img)) queueWhenVisible(img);
  }

  // Every image load, including a lazy loader swapping a placeholder for the real page.
  // 'load' does not bubble, but it can be caught in the capture phase on the document.
  document.addEventListener(
    'load',
    (e) => {
      const img = e.target;
      if (io && img instanceof HTMLImageElement && (states.get(img)?.status ?? 'idle') === 'idle' && isCandidate(img)) queueWhenVisible(img);
    },
    true,
  );

  function applyAutoMode() {
    if (autoEnabled() && !io) {
      io = new IntersectionObserver(
        (entries) => {
          for (const en of entries) {
            if (!en.isIntersecting) continue;
            io.unobserve(en.target);
            const st = getState(en.target);
            if (st.status === 'idle' && isCandidate(en.target)) translateImg(en.target);
          }
        },
        { rootMargin: '1200px 0px' },
      );
      domObserver = new MutationObserver((records) => {
        for (const rec of records)
          for (const node of rec.addedNodes) {
            if (node.nodeType !== 1) continue;
            const imgs = node.tagName === 'IMG' ? [node] : node.querySelectorAll?.('img') ?? [];
            // Images still loading are picked up by the document 'load' listener.
            for (const img of imgs) if (isCandidate(img)) queueWhenVisible(img);
          }
      });
      domObserver.observe(document.documentElement, { childList: true, subtree: true });
      scanForAuto();
    } else if (!autoEnabled() && io) {
      io.disconnect();
      domObserver.disconnect();
      io = null;
      domObserver = null;
    }
  }
}
