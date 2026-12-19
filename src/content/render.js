// Redraw ("typesetting"): erase the original text and draw the translation in its place.
// Runs in the content script on an image the extension already owns as a data URL, so the
// canvas is never tainted and page fonts are available.

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0e00-\u0e7f]/;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không tải được ảnh để vẽ lại.'));
    img.src = url;
  });
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const diff = (d, i, c) => Math.max(Math.abs(d[i] - c[0]), Math.abs(d[i + 1] - c[1]), Math.abs(d[i + 2] - c[2]));

function median(hist, n) {
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc * 2 >= n) return v;
  }
  return 255;
}

/**
 * Look at the pixels around and inside a text box to decide how to erase it:
 *  - "solid": text on a flat background (a normal speech bubble) -> fill with that colour,
 *    and grow the layout area to the flat region so longer translations still fit;
 *  - "art": text drawn over artwork -> blur it out under a translucent plate.
 */
function analyze(ctx, r, W, H) {
  const bw = r.x1 - r.x0;
  const bh = r.y1 - r.y0;
  const pad = Math.max(2, Math.round(Math.min(bw, bh) * 0.06));
  const box = {
    x0: clamp(r.x0 - pad, 0, W),
    y0: clamp(r.y0 - pad, 0, H),
    x1: clamp(r.x1 + pad, 0, W),
    y1: clamp(r.y1 + pad, 0, H),
  };

  // Search window: the box plus room to grow.
  // Relative to the longer side, so a tall column of vertical text can grow sideways.
  const growX = Math.round(Math.max(bw, bh) * 0.4) + 4;
  const growY = growX;
  const win = {
    x0: clamp(box.x0 - growX, 0, W),
    y0: clamp(box.y0 - growY, 0, H),
    x1: clamp(box.x1 + growX, 0, W),
    y1: clamp(box.y1 + growY, 0, H),
  };
  const ww = win.x1 - win.x0;
  const wh = win.y1 - win.y0;
  const data = ctx.getImageData(win.x0, win.y0, ww, wh).data;
  const at = (x, y) => ((y - win.y0) * ww + (x - win.x0)) * 4;

  // Background colour = per-channel median of a thin ring just outside the box.
  const ring = Math.max(2, Math.round(Math.min(bw, bh) * 0.08));
  const hr = new Uint32Array(256);
  const hg = new Uint32Array(256);
  const hb = new Uint32Array(256);
  const ringPx = [];
  for (let y = Math.max(win.y0, box.y0 - ring); y < Math.min(win.y1, box.y1 + ring); y++) {
    for (let x = Math.max(win.x0, box.x0 - ring); x < Math.min(win.x1, box.x1 + ring); x++) {
      if (x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1) continue;
      const i = at(x, y);
      hr[data[i]]++;
      hg[data[i + 1]]++;
      hb[data[i + 2]]++;
      ringPx.push(i);
    }
  }
  if (ringPx.length === 0) {
    // Box covers the whole image edge-to-edge; sample its own pixels instead.
    for (let y = box.y0; y < box.y1; y++)
      for (let x = box.x0; x < box.x1; x++) {
        const i = at(x, y);
        hr[data[i]]++;
        hg[data[i + 1]]++;
        hb[data[i + 2]]++;
        ringPx.push(i);
      }
  }
  const n = ringPx.length || 1;
  const bg = [median(hr, n), median(hg, n), median(hb, n)];
  const TOL = 38;
  const ringUniform = ringPx.filter((i) => diff(data, i, bg) < TOL).length / n;

  let inside = 0;
  let total = 0;
  for (let y = box.y0; y < box.y1; y += 2)
    for (let x = box.x0; x < box.x1; x += 2) {
      total++;
      if (diff(data, at(x, y), bg) < TOL) inside++;
    }
  const insideUniform = total ? inside / total : 0;
  const solid = ringUniform > 0.72 && insideUniform > 0.4;

  if (solid) snapToText(box, win, data, at, bg, TOL);

  // Grow the layout area while the next row/column is still flat background.
  const area = { ...box };
  if (!solid && bh > bw * 1.6) {
    // Vertical text over art: horizontal translation needs a wider column.
    const half = Math.max(bw / 2, Math.min(bh * 0.45, W * 0.2));
    const cx = (box.x0 + box.x1) / 2;
    area.x0 = Math.round(clamp(cx - half, 0, W));
    area.x1 = Math.round(clamp(cx + half, 0, W));
  }
  if (solid) {
    const rowFlat = (y, xa, xb) => {
      let ok = 0;
      for (let x = xa; x < xb; x++) if (diff(data, at(x, y), bg) < TOL) ok++;
      return ok / Math.max(1, xb - xa) > 0.96;
    };
    const colFlat = (x, ya, yb) => {
      let ok = 0;
      for (let y = ya; y < yb; y++) if (diff(data, at(x, y), bg) < TOL) ok++;
      return ok / Math.max(1, yb - ya) > 0.96;
    };
    // Grow one pixel per side per pass, alternating sides so the area stays centred,
    // until no side can grow: this finds a rectangle inscribed in the bubble.
    let changed = true;
    while (changed) {
      changed = false;
      if (area.x0 - 1 >= win.x0 && colFlat(area.x0 - 1, area.y0, area.y1)) (area.x0--, (changed = true));
      if (area.x1 + 1 <= win.x1 && colFlat(area.x1, area.y0, area.y1)) (area.x1++, (changed = true));
      if (area.y0 - 1 >= win.y0 && rowFlat(area.y0 - 1, area.x0, area.x1)) (area.y0--, (changed = true));
      if (area.y1 + 1 <= win.y1 && rowFlat(area.y1, area.x0, area.x1)) (area.y1++, (changed = true));
    }
    // Leave a margin so text does not touch the bubble outline.
    const mx = Math.round((area.x1 - area.x0 - (box.x1 - box.x0)) * 0.25);
    const my = Math.round((area.y1 - area.y0 - (box.y1 - box.y0)) * 0.25);
    area.x0 += mx;
    area.x1 -= mx;
    area.y0 += my;
    area.y1 -= my;
  }

  const lum = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2];
  return {
    region: r,
    box,
    area,
    bg,
    solid,
    textColor: lum > 140 ? '#141414' : '#fafafa',
    strokeColor: lum > 140 ? 'rgba(255,255,255,0.95)' : 'rgba(0,0,0,0.9)',
  };
}

/**
 * Detected boxes are sometimes a few pixels too tight, leaving bits of glyphs behind.
 * Inside a flat bubble, push each edge out past nearby ink as long as flat background
 * follows it (so we stop at stray glyph pieces, never at the bubble outline or art).
 */
function snapToText(box, win, data, at, bg, tol) {
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  const reach = Math.max(4, Math.round(Math.min(bw, bh) * 0.25));
  const CLEAR_RUN = 3;
  const rowFlat = (y) => {
    for (let x = box.x0; x < box.x1; x++) if (diff(data, at(x, y), bg) >= tol) return false;
    return true;
  };
  const colFlat = (x) => {
    for (let y = box.y0; y < box.y1; y++) if (diff(data, at(x, y), bg) >= tol) return false;
    return true;
  };
  // Returns how far to move the edge (0 = keep).
  const scan = (start, step, limit, flat) => {
    let lastInk = -1;
    let run = 0;
    for (let d = 0; d < reach; d++) {
      const p = start + d * step;
      if (step > 0 ? p >= limit : p < limit) return 0; // ran out of window: unsure, keep
      if (flat(p)) {
        if (++run >= CLEAR_RUN) return lastInk + 1;
      } else {
        lastInk = d;
        run = 0;
      }
    }
    return 0; // ink all the way: outline or art, keep
  };
  const down = scan(box.y1, 1, win.y1, rowFlat);
  const up = scan(box.y0 - 1, -1, win.y0, rowFlat);
  const right = scan(box.x1, 1, win.x1, colFlat);
  const left = scan(box.x0 - 1, -1, win.x0, colFlat);
  box.y1 += down;
  box.y0 -= up;
  box.x1 += right;
  box.x0 -= left;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

function erase(ctx, p, canvas) {
  const { box, bg } = p;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  if (p.solid) {
    ctx.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
    roundRect(ctx, box.x0, box.y0, w, h, Math.min(w, h) * 0.2);
    ctx.fill();
    return;
  }
  // Text over art: blur the area so the glyphs disappear, then a soft plate for contrast.
  const blur = Math.max(4, Math.round(Math.min(w, h) * 0.12));
  const tmp = document.createElement('canvas');
  tmp.width = w + blur * 4;
  tmp.height = h + blur * 4;
  const tctx = tmp.getContext('2d');
  tctx.filter = `blur(${blur}px)`;
  tctx.drawImage(canvas, box.x0 - blur * 2, box.y0 - blur * 2, tmp.width, tmp.height, 0, 0, tmp.width, tmp.height);
  ctx.save();
  roundRect(ctx, box.x0, box.y0, w, h, Math.min(w, h) * 0.25);
  ctx.clip();
  ctx.drawImage(tmp, blur * 2, blur * 2, w, h, box.x0, box.y0, w, h);
  ctx.fillStyle = `rgba(${bg[0]},${bg[1]},${bg[2]},0.55)`;
  ctx.fillRect(box.x0, box.y0, w, h);
  ctx.restore();
}

/** Greedy line wrapping; splits by character for CJK/Thai or words that are too long. */
function wrap(ctx, text, maxW) {
  const lines = [];
  let broken = false; // true if a word had to be split mid-word
  for (const para of text.split(/\n+/)) {
    const tokens = CJK.test(para) && !para.includes(' ') ? [...para] : para.split(/\s+/).filter(Boolean);
    const joiner = CJK.test(para) && !para.includes(' ') ? '' : ' ';
    let line = '';
    for (const tok of tokens) {
      const candidate = line ? line + joiner + tok : tok;
      if (ctx.measureText(candidate).width <= maxW) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (ctx.measureText(tok).width <= maxW) {
        line = tok;
      } else {
        // Hard-break an overlong word.
        broken = broken || joiner !== '';
        let part = '';
        for (const ch of tok) {
          if (ctx.measureText(part + ch).width > maxW && part) {
            lines.push(part);
            part = ch;
          } else part += ch;
        }
        line = part;
      }
    }
    if (line) lines.push(line);
  }
  return { lines, broken };
}

const LINE_HEIGHT = 1.17;

function layout(ctx, text, area, opts, W) {
  const w = Math.max(8, area.x1 - area.x0);
  const h = Math.max(8, area.y1 - area.y0);
  const font = (size) => `${opts.fontWeight} ${size}px ${opts.fontFamily}`;
  const minSize = Math.max(7, Math.round(W * 0.011));
  let lo = minSize;
  let hi = Math.max(minSize, Math.min(Math.round(h), Math.round(W * 0.055)));
  let best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    ctx.font = font(mid);
    const { lines, broken } = wrap(ctx, text, w);
    const height = lines.length * mid * LINE_HEIGHT;
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    // Prefer a smaller font over splitting a word in the middle.
    if (!broken && height <= h && widest <= w) {
      best = { size: mid, lines };
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (!best) {
    ctx.font = font(minSize);
    best = { size: minSize, lines: wrap(ctx, text, w).lines };
  }
  return best;
}

function drawText(ctx, p, opts, W) {
  let text = p.region.translation;
  if (opts.uppercase) text = text.toLocaleUpperCase();
  const { size, lines } = layout(ctx, text, p.area, opts, W);
  ctx.font = `${opts.fontWeight} ${size}px ${opts.fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = (p.area.x0 + p.area.x1) / 2;
  const cy = (p.area.y0 + p.area.y1) / 2;
  const lh = size * LINE_HEIGHT;
  const top = cy - (lines.length * lh) / 2 + lh / 2;
  // Outline: always for text over art, and a thin one on bubbles for readability.
  const needStroke = !p.solid || p.region.kind === 'sfx';
  lines.forEach((line, i) => {
    const y = top + i * lh;
    if (needStroke) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2, size * 0.2);
      ctx.strokeStyle = p.strokeColor;
      ctx.strokeText(line, cx, y);
    }
    ctx.fillStyle = p.textColor;
    ctx.fillText(line, cx, y);
  });
}

/**
 * Produce the translated page.
 * @param {string} imageDataUrl - the exact pixels the regions were detected on
 * @param {Array} regions - {x0,y0,x1,y1,kind,translation} in those pixels
 * @returns {Promise<Blob>}
 */
export async function renderTranslated(imageDataUrl, regions, opts) {
  const img = await loadImage(imageDataUrl);
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);

  // Analyse every region on the untouched page first, then erase, then draw.
  const plans = regions.map((r) => analyze(ctx, r, W, H));
  for (const p of plans) erase(ctx, p, canvas);
  for (const p of plans) drawText(ctx, p, opts, W);

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'),
  );
}
