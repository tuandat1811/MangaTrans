// Dev harness for the free engine's OCR: bubble detection + Tesseract on the fixture page.
// Build with `npm run demo`, serve test/ together with dist/tesseract/ (see README).
import { detectBubbles } from '../src/free/detect.js';
import { ocrPage, setAssetBase } from '../src/free/ocr.js';
import { drawFixture } from './fixture.js';

setAssetBase(new URL('tesseract/', location.href).href);
const c = drawFixture();
const boxes = detectBubbles(c.getContext('2d').getImageData(0, 0, c.width, c.height));

// Show detections.
const view = document.createElement('canvas');
view.width = c.width;
view.height = c.height;
const v = view.getContext('2d');
v.drawImage(c, 0, 0);
v.lineWidth = 3;
for (const b of boxes) {
  v.strokeStyle = '#0a0';
  v.strokeRect(b.bubble.x0, b.bubble.y0, b.bubble.x1 - b.bubble.x0, b.bubble.y1 - b.bubble.y0);
  v.strokeStyle = '#e00';
  v.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
}
document.getElementById('view').src = view.toDataURL();
const log = document.getElementById('log');
log.textContent = `Detected ${boxes.length} bubbles: ${JSON.stringify(boxes.map(({ x0, y0, x1, y1 }) => [x0, y0, x1, y1]))}\nOCR…\n`;

const t0 = performance.now();
ocrPage(c, 'ja', (d, t) => (document.title = `ocr ${d}/${t}`))
  .then((regions) => {
    log.textContent += regions.map((r) => `[${r.x0},${r.y0}] ${r.source}`).join('\n');
    log.textContent += `\n(${Math.round(performance.now() - t0)} ms)`;
    document.title = 'done';
  })
  .catch((e) => {
    log.textContent += `ERROR: ${e?.message ?? e}`;
    document.title = 'error';
  });
