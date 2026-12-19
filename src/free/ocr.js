// In-browser OCR with Tesseract.js, used by the free engines. Runs in a page that can start
// Web Workers (the extension's offscreen document, or the dev demo page).
import { createWorker } from 'tesseract.js';
import { detectBubbles } from './detect.js';

// Tesseract language data per source language: [horizontal, vertical].
const TESS_LANGS = {
  ja: ['jpn', 'jpn_vert'],
  ko: ['kor', 'kor_vert'],
  zh: ['chi_sim', 'chi_sim_vert'],
  'zh-TW': ['chi_tra', 'chi_tra_vert'],
  en: ['eng', 'eng'],
};

// Characters a real line of each language must contain.
const SCRIPT = {
  ja: /[\u3040-\u30ff\u4e00-\u9fff]/,
  ko: /[\uac00-\ud7af]/,
  zh: /[\u4e00-\u9fff]/,
  'zh-TW': /[\u4e00-\u9fff]/,
  en: /[A-Za-z]{2}/,
};

// Use the vertical model when the text box is this many times taller than wide.
const VERTICAL_RATIO = { ja: 1.15, 'zh-TW': 1.15, ko: 3, zh: 3 };

const CJK_CHAR = '[\\u3000-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af\\uff00-\\uffef]';
const SPACE_BETWEEN_CJK = new RegExp(`(${CJK_CHAR})\\s+(?=${CJK_CHAR})`, 'g');

let assetBase = '';
const workers = new Map(); // traineddata name -> Promise<Worker>

/** Where tesseract's worker.min.js and core files are served from (must end with '/'). */
export function setAssetBase(url) {
  assetBase = url;
}

function getWorker(lang, vertical) {
  const key = `${lang}:${vertical ? 'v' : 'h'}`;
  if (!workers.has(key)) {
    const p = (async () => {
      const w = await createWorker(lang, 1 /* LSTM only */, {
        workerPath: `${assetBase}worker.min.js`,
        corePath: assetBase,
        workerBlobURL: false,
        // Language data (a few MB) is downloaded once from the jsDelivr CDN and cached
        // in IndexedDB by tesseract.js.
      });
      await w.setParameters({
        tessedit_pageseg_mode: vertical ? '5' : '6', // 5 = vertical block, 6 = uniform block
        preserve_interword_spaces: '1',
      });
      return w;
    })();
    p.catch(() => workers.delete(key));
    workers.set(key, p);
  }
  return workers.get(key);
}

function cleanText(text, sourceLang) {
  let t = text.replace(/\s*\n\s*/g, sourceLang === 'en' || sourceLang === 'ko' ? ' ' : '');
  t = t.replace(SPACE_BETWEEN_CJK, '$1');
  t = t.replace(/[|_~`^<>{}\[\]\\]/g, '').replace(/\s{2,}/g, ' ').trim();
  return t;
}

/**
 * Find speech bubbles and read their text.
 * @param {HTMLCanvasElement|OffscreenCanvas} canvas full-resolution page
 * @param {string} sourceLang ja | ko | zh | zh-TW | en
 * @returns {Promise<Array<{x0,y0,x1,y1,kind,source}>>}
 */
export async function ocrPage(canvas, sourceLang, onProgress) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const boxes = detectBubbles(image);
  const langs = TESS_LANGS[sourceLang] ?? TESS_LANGS.ja;
  const script = SCRIPT[sourceLang] ?? SCRIPT.ja;

  const out = [];
  let done = 0;
  onProgress?.(0, boxes.length);
  for (const b of boxes) {
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    // Japanese and traditional Chinese are usually set vertically; Korean manhwa and
    // simplified Chinese manhua almost always horizontally, even in tall narrow bubbles.
    const verticalRatio = VERTICAL_RATIO[sourceLang] ?? Infinity;
    const vertical = h > w * verticalRatio;
    // Crop with a white margin and upscale small text: Tesseract likes ~30px glyphs.
    const margin = 8;
    const scale = Math.min(4, Math.max(1, 120 / Math.min(w, h)));
    const crop = document.createElement('canvas');
    crop.width = Math.round((w + margin * 2) * scale);
    crop.height = Math.round((h + margin * 2) * scale);
    const cctx = crop.getContext('2d');
    cctx.fillStyle = '#fff';
    cctx.fillRect(0, 0, crop.width, crop.height);
    cctx.imageSmoothingQuality = 'high';
    cctx.drawImage(canvas, b.x0, b.y0, w, h, margin * scale, margin * scale, w * scale, h * scale);

    // A model that cannot load fails the whole page, so an incomplete result is never cached.
    const worker = await getWorker(vertical ? langs[1] : langs[0], vertical);
    try {
      const { data } = await worker.recognize(crop);
      const text = cleanText(data.text || '', sourceLang);
      if (text && script.test(text) && (data.confidence ?? 100) >= 25) {
        out.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, kind: 'speech', source: text });
      }
    } catch (e) {
      console.warn('[MangaTrans] OCR failed for a bubble', e);
    }
    onProgress?.(++done, boxes.length);
  }
  return out;
}
