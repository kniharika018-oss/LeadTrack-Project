// =============================================================================
// Pure Node.js PNG Icon Generator for LeadTrack PWA (Zero external deps!)
// Generates icon-192.png, icon-512.png, and icon-maskable-512.png
// Brand mark: Emerald #145C45 with clean upward trendline (NO LIC logo!)
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crc = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crc, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function roundedRectDist(px, py, x, y, w, h, r) {
  const cx = Math.max(x + r, Math.min(x + w - r, px));
  const cy = Math.max(y + r, Math.min(y + h - r, py));
  return Math.hypot(px - cx, py - cy) - r;
}

function createIconPNG(size, maskable = false) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const pad = maskable ? 0.14 : 0.0;
  const s = size * (1 - pad * 2);
  const ox = size * pad;
  const oy = size * pad;

  const p = (nx, ny) => [ox + nx * s, oy + ny * s];
  const [ax, ay] = p(0.24, 0.66);
  const [bx, by] = p(0.41, 0.48);
  const [cx, cy] = p(0.54, 0.57);
  const [dx, dy] = p(0.76, 0.31);
  const [h1x, h1y] = p(0.62, 0.31);
  const [h2x, h2y] = p(0.76, 0.45);
  const strokeHalf = s * 0.042;

  for (let y = 0; y < size; y++) {
    const rowOffset = y * (size * 4 + 1);
    raw[rowOffset] = 0; // filter: None
    for (let x = 0; x < size; x++) {
      const idx = rowOffset + 1 + x * 4;
      let r = 20, g = 92, b = 69, a = 255; // #145C45

      if (!maskable) {
        const bgD = roundedRectDist(x, y, 0, 0, size - 1, size - 1, size * 0.21);
        if (bgD > 0.5) {
          raw[idx] = 0; raw[idx + 1] = 0; raw[idx + 2] = 0; raw[idx + 3] = 0;
          continue;
        }
      }

      // Subtle inner rounded square
      const innerD = roundedRectDist(x, y, ox + s * 0.14, oy + s * 0.14, s * 0.72, s * 0.72, s * 0.14);
      if (innerD < 0) {
        r = 25; g = 109; b = 82;
      }

      // Trendline + arrowhead
      const d1 = distToSegment(x, y, ax, ay, bx, by);
      const d2 = distToSegment(x, y, bx, by, cx, cy);
      const d3 = distToSegment(x, y, cx, cy, dx, dy);
      const d4 = distToSegment(x, y, h1x, h1y, dx, dy);
      const d5 = distToSegment(x, y, dx, dy, h2x, h2y);
      const dLine = Math.min(d1, d2, d3, d4, d5);

      if (dLine <= strokeHalf) {
        r = 232; g = 243; b = 237; // #E8F3ED
      }

      // Vertex highlights
      if (Math.hypot(x - dx, y - dy) <= strokeHalf * 1.15) {
        r = 255; g = 255; b = 255;
      } else if (
        Math.hypot(x - ax, y - ay) <= strokeHalf * 1.05 ||
        Math.hypot(x - bx, y - by) <= strokeHalf * 1.05 ||
        Math.hypot(x - cx, y - cy) <= strokeHalf * 1.05
      ) {
        r = 167; g = 243; b = 208;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

const outDir = path.resolve('assets', 'icons');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon-192.png'), createIconPNG(192, false));
fs.writeFileSync(path.join(outDir, 'icon-512.png'), createIconPNG(512, false));
fs.writeFileSync(path.join(outDir, 'icon-maskable-512.png'), createIconPNG(512, true));
console.log('Generated PWA PNG icons in assets/icons/');
