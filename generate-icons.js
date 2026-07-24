/**
 * generate-icons.js
 * Run with: node generate-icons.js
 * Creates icons/icon{16,32,48,128}.png
 */

"use strict";

const zlib = require("zlib");
const fs = require("fs");
const path = require("path");

// ─── CRC-32 table ─────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++)
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const t = Buffer.from(type, "ascii");
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.allocUnsafe(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

// ─── PNG builder ──────────────────────────────────────────────────────────────

function buildPNG(size, draw) {
  // IHDR
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = ihdr[11] = ihdr[12] = 0;

  // Raw image data: one filter byte (None=0) per row, then size*4 RGBA bytes
  const stride = 1 + size * 4;
  const raw = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter: None
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = draw(x, y, size);
      const o = y * stride + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    SIG,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ─── Icon drawing ─────────────────────────────────────────────────────────────
// Draws a simple trash-can silhouette in slate-blue (#4a7bc8) on transparent.

function drawTrashCan(x, y, size) {
  const R = 0x4a,
    G = 0x7b,
    B = 0xc8; // slate blue

  const nx = x / size; // 0..1
  const ny = y / size;

  // Handle (hollow arc, simplified as hollow rectangle)
  // Outer: x 0.33..0.67, y 0.03..0.16
  // Thickness: ~0.045
  const HX1 = 0.33,
    HX2 = 0.67,
    HY1 = 0.03,
    HY2 = 0.16,
    HT = 0.045;
  if (nx >= HX1 && nx <= HX2 && ny >= HY1 && ny <= HY2) {
    if (ny <= HY1 + HT || ny >= HY2 - HT || nx <= HX1 + HT || nx >= HX2 - HT) {
      return [R, G, B, 255];
    }
  }

  // Lid (solid): x 0.09..0.91, y 0.18..0.26
  if (nx >= 0.09 && nx <= 0.91 && ny >= 0.18 && ny <= 0.26) {
    return [R, G, B, 255];
  }

  // Body: x 0.17..0.83, y 0.28..0.94 (very slight taper)
  const BY1 = 0.28,
    BY2 = 0.94;
  if (ny >= BY1 && ny <= BY2) {
    const t = (ny - BY1) / (BY2 - BY1);
    const bx1 = 0.17 + t * 0.03;
    const bx2 = 0.83 - t * 0.03;
    if (nx >= bx1 && nx <= bx2) {
      // Vertical cut-out slots (3 lines)
      const SY1 = 0.36,
        SY2 = 0.87,
        SW = 0.05;
      if (ny >= SY1 && ny <= SY2) {
        for (const cx of [0.35, 0.5, 0.65]) {
          if (nx >= cx - SW / 2 && nx <= cx + SW / 2) return [0, 0, 0, 0];
        }
      }
      return [R, G, B, 255];
    }
  }

  return [0, 0, 0, 0]; // transparent
}

// ─── Main ─────────────────────────────────────────────────────────────────────

const iconsDir = path.join(__dirname, "icons");
if (!fs.existsSync(iconsDir)) fs.mkdirSync(iconsDir, { recursive: true });

for (const size of [16, 32, 48, 128]) {
  const png = buildPNG(size, drawTrashCan);
  const dest = path.join(iconsDir, `icon${size}.png`);
  fs.writeFileSync(dest, png);
  console.log(`  created ${dest}`);
}

console.log("Icons generated successfully.");
