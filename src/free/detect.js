// Speech-bubble text detection without AI (used by the free engines).
//
// Idea: a speech bubble is a large, compact region of near-white pixels whose inside is
// "punched out" by dark glyphs. We label connected white regions, keep the bubble-shaped
// ones, and return the bounding box of the dark pixels enclosed by each of them.
// It does not find text drawn directly over artwork; the AI engine handles that.

const WHITE = 200; // luminance >= WHITE counts as bubble paper
const INK = 140; // luminance < INK counts as glyph ink
const MAX_PIXELS = 4_000_000; // analyse a downscaled copy above this

/**
 * @param {ImageData|{data:Uint8ClampedArray,width:number,height:number}} img full-resolution pixels
 * @returns {Array<{x0:number,y0:number,x1:number,y1:number,bubble:{x0:number,y0:number,x1:number,y1:number}}>}
 *   text boxes in full-resolution pixels, top-to-bottom
 */
export function detectBubbles(img) {
  const { width: W0, height: H0 } = img;
  const s = Math.min(1, Math.sqrt(MAX_PIXELS / (W0 * H0)));
  const W = Math.max(1, Math.round(W0 * s));
  const H = Math.max(1, Math.round(H0 * s));

  // Luminance (nearest-neighbour downscale; good enough for layout analysis).
  const lum = new Uint8Array(W * H);
  const src = img.data;
  for (let y = 0; y < H; y++) {
    const sy = Math.min(H0 - 1, Math.floor(y / s));
    for (let x = 0; x < W; x++) {
      const sx = Math.min(W0 - 1, Math.floor(x / s));
      const i = (sy * W0 + sx) * 4;
      lum[y * W + x] = (src[i] * 299 + src[i + 1] * 587 + src[i + 2] * 114) / 1000;
    }
  }

  // Label 4-connected white components with an explicit stack flood fill.
  const label = new Int32Array(W * H);
  const comps = [];
  const stack = new Int32Array(W * H);
  for (let start = 0; start < W * H; start++) {
    if (label[start] || lum[start] < WHITE) continue;
    const id = comps.length + 1;
    const c = { id, count: 0, x0: W, y0: H, x1: -1, y1: -1 };
    let sp = 0;
    stack[sp++] = start;
    label[start] = id;
    while (sp) {
      const p = stack[--sp];
      const x = p % W;
      const y = (p - x) / W;
      c.count++;
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      if (x > 0 && !label[p - 1] && lum[p - 1] >= WHITE) (label[p - 1] = id), (stack[sp++] = p - 1);
      if (x < W - 1 && !label[p + 1] && lum[p + 1] >= WHITE) (label[p + 1] = id), (stack[sp++] = p + 1);
      if (y > 0 && !label[p - W] && lum[p - W] >= WHITE) (label[p - W] = id), (stack[sp++] = p - W);
      if (y < H - 1 && !label[p + W] && lum[p + W] >= WHITE) (label[p + W] = id), (stack[sp++] = p + W);
    }
    comps.push(c);
  }

  const minSide = Math.max(12, W * 0.045);
  const results = [];
  for (const c of comps) {
    const bw = c.x1 - c.x0 + 1;
    const bh = c.y1 - c.y0 + 1;
    if (bw < minSide || bh < minSide) continue; // too small to hold text
    if (bw > W * 0.92) continue; // page background / gutters spanning the width
    if (bh > Math.max(W * 1.6, H * 0.9)) continue; // implausibly tall
    if (c.count / (bw * bh) < 0.35) continue; // thin / stringy shapes are not bubbles

    // Ink enclosed by the bubble: dark pixels between the leftmost and rightmost
    // bubble pixels of their row and the topmost and bottommost of their column.
    const rowL = new Int32Array(bh).fill(-1);
    const rowR = new Int32Array(bh).fill(-1);
    const colT = new Int32Array(bw).fill(-1);
    const colB = new Int32Array(bw).fill(-1);
    for (let y = c.y0; y <= c.y1; y++)
      for (let x = c.x0; x <= c.x1; x++) {
        if (label[y * W + x] !== c.id) continue;
        const ry = y - c.y0;
        const rx = x - c.x0;
        if (rowL[ry] < 0) rowL[ry] = x;
        rowR[ry] = x;
        if (colT[rx] < 0) colT[rx] = y;
        colB[rx] = y;
      }
    let ink = 0;
    let tx0 = W;
    let ty0 = H;
    let tx1 = -1;
    let ty1 = -1;
    for (let y = c.y0; y <= c.y1; y++) {
      const ry = y - c.y0;
      if (rowL[ry] < 0) continue;
      for (let x = rowL[ry] + 1; x < rowR[ry]; x++) {
        const p = y * W + x;
        if (label[p] === c.id || lum[p] >= INK) continue;
        const rx = x - c.x0;
        if (colT[rx] < 0 || y <= colT[rx] || y >= colB[rx]) continue;
        ink++;
        if (x < tx0) tx0 = x;
        if (x > tx1) tx1 = x;
        if (y < ty0) ty0 = y;
        if (y > ty1) ty1 = y;
      }
    }
    if (ink < 12) continue;
    const ratio = ink / c.count;
    if (ratio < 0.01 || ratio > 0.6) continue;
    const tw = tx1 - tx0 + 1;
    const th = ty1 - ty0 + 1;
    if (tw < 4 || th < 4) continue;
    // Text fills a decent part of its own box (rules out a single stray line).
    if (ink / (tw * th) < 0.04) continue;

    const up = (v) => Math.round(v / s);
    results.push({
      x0: up(tx0),
      y0: up(ty0),
      x1: Math.min(W0, up(tx1 + 1)),
      y1: Math.min(H0, up(ty1 + 1)),
      bubble: { x0: up(c.x0), y0: up(c.y0), x1: Math.min(W0, up(c.x1 + 1)), y1: Math.min(H0, up(c.y1 + 1)) },
    });
  }
  return results.sort((a, b) => a.y0 - b.y0 || b.x0 - a.x0);
}
