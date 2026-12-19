// MangaTrans service worker: message router, context menus, image access, OCR + translation, cache.
import { getSettings, getLibreKey } from '../shared/settings.js';
import { UserError } from './errors.js';
import { fetchImage, dataUrlToBlob, blobToDataUrl, sha256Hex, captureRegion } from './image.js';
import { getCached, setCached, cacheStats, clearCache } from './cache.js';
import { translateTexts } from './freeTranslate.js';

// ---------------------------------------------------------------------------
// Menus and shortcuts

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'mt-image', title: 'Dịch ảnh này (MangaTrans)', contexts: ['image'] });
  chrome.contextMenus.create({ id: 'mt-page', title: 'Dịch tất cả ảnh truyện trên trang', contexts: ['page'] });
  if (reason === 'install') chrome.runtime.openOptionsPage();
  // Tabs opened before install/update have no (or an orphaned) content script: add it now,
  // so the user does not have to reload every page.
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file:///*'] });
  for (const tab of tabs) injectContentScript(tab.id).catch(() => {});
});

function injectContentScript(tabId) {
  return chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
}

function sendToTab(tabId, message, frameId) {
  const opts = frameId === undefined ? undefined : { frameId };
  return chrome.tabs.sendMessage(tabId, message, opts).catch(() => {});
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'mt-image') {
    sendToTab(tab.id, { type: 'mt:translate-src', src: info.srcUrl }, info.frameId);
  } else if (info.menuItemId === 'mt-page') {
    sendToTab(tab.id, { type: 'mt:translate-all' });
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  const tabId = tab?.id ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
  if (!tabId) return;
  if (command === 'translate-page') sendToTab(tabId, { type: 'mt:translate-all' });
  if (command === 'toggle-original') sendToTab(tabId, { type: 'mt:toggle-all' });
});

// ---------------------------------------------------------------------------
// Keep the service worker alive while OCR / translation jobs are in flight
// (an extension API call resets the idle timer).

let inFlight = 0;
let keepAlive = null;
function jobStarted() {
  if (inFlight++ === 0) keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
}
function jobEnded() {
  if (--inFlight === 0) clearInterval(keepAlive);
}

// ---------------------------------------------------------------------------
// Translation

// OCR runs in an offscreen document (Tesseract needs Web Workers), then a free engine translates.

let creatingOffscreen = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  creatingOffscreen ??= chrome.offscreen
    .createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Run OCR (Tesseract.js) on comic images for the free translation engines.',
    })
    .finally(() => (creatingOffscreen = null));
  await creatingOffscreen;
}

async function translatePage(blob, settings, jobId) {
  await ensureOffscreen();
  const ocr = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'ocr',
    jobId,
    dataUrl: await blobToDataUrl(blob),
    sourceLang: settings.sourceLang,
  });
  if (!ocr?.ok) throw new UserError('OCR', ocr?.message ?? 'OCR lỗi.');
  const translations = await translateTexts(
    settings.engine,
    ocr.regions.map((r) => r.source),
    settings.sourceLang,
    settings.targetLang,
    { libreUrl: settings.libreUrl, libreKey: await getLibreKey(), myMemoryEmail: settings.myMemoryEmail },
  );
  const regions = ocr.regions
    .map((r, i) => ({ ...r, translation: (translations[i] ?? '').trim() }))
    .filter((r) => r.translation);
  return { width: ocr.width, height: ocr.height, regions };
}

function cacheKey(hash, s) {
  return [hash, s.engine, s.sourceLang, s.targetLang].join('|');
}

// Where to send progress for a job: jobId -> { tabId, frameId }.
const jobTargets = new Map();
function reportProgress(jobId, done, total) {
  const t = jobTargets.get(jobId);
  if (t) sendToTab(t.tabId, { type: 'mt:progress', jobId, done, total }, t.frameId);
}

// Concurrent requests for the same image (e.g. duplicate <img> tags) share one job.
const pending = new Map();

async function handleTranslate(msg, sender) {
  const tabId = sender.tab?.id;
  const frameId = sender.frameId;

  // 1. Get the image bytes.
  let blob;
  let returnImage = true;
  if (msg.dataUrl) {
    blob = await dataUrlToBlob(msg.dataUrl);
    returnImage = false; // the content script already has these pixels
  } else if (msg.capture) {
    if (tabId === undefined) throw new UserError('CAPTURE', 'Không chụp được tab.');
    blob = await captureRegion(sender.tab.windowId, msg.capture.rect, msg.capture.viewportWidth);
  } else {
    try {
      blob = await fetchImage(msg.src, sender.tab?.url ?? msg.pageUrl);
    } catch (e) {
      return { ok: false, code: 'NEED_PIXELS', message: String(e?.message ?? e) };
    }
  }

  // 2. Cached?
  const settings = await getSettings();
  const hash = await sha256Hex(blob);
  const key = cacheKey(hash, settings);

  let result = await getCached(key);
  const cached = !!result;
  if (!result) {
    let job = pending.get(key);
    if (!job) {
      if (tabId !== undefined) jobTargets.set(msg.jobId, { tabId, frameId });
      jobStarted();
      job = translatePage(blob, settings, msg.jobId).finally(() => {
        pending.delete(key);
        jobTargets.delete(msg.jobId);
        jobEnded();
      });
      pending.set(key, job);
    }
    result = await job;
    await setCached(key, result);
  }

  return {
    ok: true,
    cached,
    width: result.width,
    height: result.height,
    regions: result.regions,
    imageDataUrl: returnImage ? await blobToDataUrl(blob) : undefined,
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target === 'offscreen') return false;
  let work;
  switch (msg?.type) {
    case 'mt:translate':
      work = handleTranslate(msg, sender);
      break;
    case 'mt:ocr-progress':
      reportProgress(msg.jobId, msg.done, msg.total);
      return false;
    case 'mt:cache-stats':
      work = cacheStats();
      break;
    case 'mt:cache-clear':
      work = clearCache().then(() => ({ ok: true }));
      break;
    case 'mt:open-options':
      chrome.runtime.openOptionsPage();
      return false;
    default:
      return false;
  }
  work.then(sendResponse, (e) => {
    console.error('[MangaTrans]', e);
    sendResponse({ ok: false, code: e?.code ?? 'UNKNOWN', message: e?.message ?? String(e) });
  });
  return true; // keep the channel open for the async response
});
