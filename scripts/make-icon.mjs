// Draws the app icon (a send arrow on a blue rounded square) and writes it as a PNG.
// Usage: node scripts/make-icon.mjs apps/desktop/build/icon.png
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const SIZE = 1024;
const SS = 3; // supersampling per axis

function inRoundedSquare(x, y) {
  const m = 0.06 * SIZE,
    r = 0.2 * SIZE;
  const lo = m + r,
    hi = SIZE - m - r;
  const cx = Math.min(Math.max(x, lo), hi),
    cy = Math.min(Math.max(y, lo), hi);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

// The arrow: a paper-plane triangle with a notch, pointing right and slightly up.
const P = (x, y) => [x * SIZE, y * SIZE];
const plane = [P(0.24, 0.3), P(0.8, 0.5), P(0.24, 0.7), P(0.34, 0.5)];

function inPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i],
      [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    let r = 0,
      g = 0,
      b = 0,
      a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + 0.5) / SS,
          py = y + (sy + 0.5) / SS;
        if (!inRoundedSquare(px, py)) continue;
        const t = (px + py) / (2 * SIZE); // diagonal gradient
        let cr = 0x2b + (0x5b - 0x2b) * t,
          cg = 0x5f + (0x8c - 0x5f) * t,
          cb = 0xd9 + (0xff - 0xd9) * t;
        if (inPolygon(px, py, plane)) [cr, cg, cb] = [255, 255, 255];
        r += cr;
        g += cg;
        b += cb;
        a += 255;
      }
    }
    const n = SS * SS,
      o = y * (SIZE * 4 + 1) + 1 + x * 4;
    const cover = a / n / 255;
    raw[o] = cover ? r / n / cover : 0;
    raw[o + 1] = cover ? g / n / cover : 0;
    raw[o + 2] = cover ? b / n / cover : 0;
    raw[o + 3] = a / n;
  }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6; // 8-bit RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
writeFileSync(process.argv[2], png);
console.log(`wrote ${process.argv[2]} (${SIZE}x${SIZE}, ${png.length} bytes)`);
