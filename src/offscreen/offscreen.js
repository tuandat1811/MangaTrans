// Offscreen document: runs the free engines' OCR (Tesseract.js needs Web Workers, which a
// service worker cannot start). Receives an image, returns text regions.
import { ocrPage, setAssetBase } from '../free/ocr.js';

setAssetBase(chrome.runtime.getURL('tesseract/'));

let queue = Promise.resolve();

async function loadCanvas(dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen' || msg.type !== 'ocr') return false;
  // One page at a time: Tesseract workers are single-threaded anyway.
  queue = queue.then(async () => {
    try {
      const canvas = await loadCanvas(msg.dataUrl);
      const regions = await ocrPage(canvas, msg.sourceLang, (done, total) =>
        chrome.runtime.sendMessage({ type: 'mt:ocr-progress', jobId: msg.jobId, done, total }).catch(() => {}),
      );
      sendResponse({ ok: true, width: canvas.width, height: canvas.height, regions });
    } catch (e) {
      sendResponse({ ok: false, message: `OCR lỗi: ${e?.message ?? e}` });
    }
  });
  return true;
});
