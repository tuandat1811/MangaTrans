// Generates the toolbar/store icons (no dependencies): a pink tile with a white speech bubble.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y, size);
      raw.set([r, g, b, a], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Coverage-based anti-aliasing: sample each pixel 4x4.
function icon(x, y, s) {
  let bg = 0;
  let fg = 0;
  let dot = 0;
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      const u = (x + (i + 0.5) / 4) / s;
      const v = (y + (j + 0.5) / 4) / s;
      // Rounded square tile.
      const r = 0.22;
      const dx = Math.max(Math.abs(u - 0.5) - (0.5 - r), 0);
      const dy = Math.max(Math.abs(v - 0.5) - (0.5 - r), 0);
      if (dx * dx + dy * dy > r * r) continue;
      bg++;
      // Speech bubble: ellipse + tail.
      const ex = (u - 0.5) / 0.34;
      const ey = (v - 0.45) / 0.25;
      const inEllipse = ex * ex + ey * ey <= 1;
      const inTail = v > 0.6 && v < 0.82 && u > 0.3 && u < 0.46 && u - 0.3 < (0.82 - v) * 0.75;
      if (inEllipse || inTail) {
        fg++;
        // Three dots ("...") inside the bubble.
        for (const cx of [0.37, 0.5, 0.63]) if ((u - cx) ** 2 + (v - 0.45) ** 2 < 0.045 ** 2) dot++;
      }
    }
  const n = 16;
  const pink = [232, 67, 107];
  const white = [255, 255, 255];
  const ink = [60, 20, 35];
  const mix = (a, b, t) => a.map((c, k) => Math.round(c * (1 - t) + b[k] * t));
  let col = mix(pink, white, bg ? fg / bg : 0);
  col = mix(col, ink, fg ? dot / fg : 0);
  return [...col, Math.round((bg / n) * 255)];
}

mkdirSync('static/icons', { recursive: true });
for (const size of [16, 32, 48, 128]) writeFileSync(`static/icons/icon${size}.png`, png(size, icon));
console.log('icons written');
