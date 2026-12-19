// Image acquisition in the service worker: download with the reader's Referer, or crop a
// screenshot of the tab when the image itself cannot be downloaded.

// ---------------------------------------------------------------------------
// Fetching

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Many manga hosts block hotlinking unless the Referer is the reader page.
 * Requests from the service worker have no tab (tabId -1), so a session rule scoped to
 * tabId -1 rewrites the Referer only for our own fetches, never for the user's browsing.
 */
async function ensureReferer(src, pageUrl) {
  if (!pageUrl || !/^https?:/i.test(src) || !/^https?:/i.test(pageUrl)) return;
  const srcUrl = new URL(src);
  const page = new URL(pageUrl);
  const host = srcUrl.hostname;
  // Same as the browser's default policy: the full URL only to the page's own origin,
  // just the origin to other hosts (that is all hotlink protection checks).
  const referer = srcUrl.origin === page.origin ? page.origin + page.pathname + page.search : `${page.origin}/`;
  const id = (hashString(host) % 900000) + 1000;
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [
      {
        id,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{ header: 'referer', operation: 'set', value: referer }],
        },
        condition: {
          requestDomains: [host],
          tabIds: [chrome.tabs.TAB_ID_NONE],
          resourceTypes: ['xmlhttprequest', 'other'],
        },
      },
    ],
  });
}

/** Fetch an image from the page as a Blob. Throws if it is not reachable. */
export async function fetchImage(src, pageUrl) {
  if (!src || src.startsWith('blob:')) throw new Error('blob URL cannot be fetched from the extension');
  try {
    await ensureReferer(src, pageUrl);
  } catch (e) {
    console.warn('[MangaTrans] could not set Referer rule', e);
  }
  const res = await fetch(src, { credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (blob.size === 0) throw new Error('empty image');
  return blob;
}

export async function dataUrlToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return res.blob();
}

export async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function blobToDataUrl(blob) {
  return `data:${blob.type || 'image/png'};base64,${await blobToBase64(blob)}`;
}

export async function sha256Hex(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Screenshot fallback: capture the visible tab and crop the image's on-screen rectangle.
 * Used when the image itself cannot be downloaded (hotlink protection, blob URLs…).
 */
export async function captureRegion(windowId, rect, viewportWidth) {
  const shot = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  const bitmap = await createImageBitmap(await dataUrlToBlob(shot));
  const scale = bitmap.width / viewportWidth;
  const sx = Math.max(0, Math.round(rect.left * scale));
  const sy = Math.max(0, Math.round(rect.top * scale));
  const sw = Math.min(bitmap.width - sx, Math.round(rect.width * scale));
  const sh = Math.min(bitmap.height - sy, Math.round(rect.height * scale));
  if (sw < 10 || sh < 10) throw new Error('Ảnh không nằm trong vùng hiển thị.');
  const canvas = new OffscreenCanvas(sw, sh);
  canvas.getContext('2d').drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/png' });
}
