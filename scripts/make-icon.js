'use strict';

/*
 * Draws the app icon (a white capsule on a blue rounded square) as
 * build/icon.png (512x512 RGBA). No image libraries are needed: the script
 * renders pixels with signed distance functions and writes a PNG with zlib.
 * electron-builder converts this PNG into the Windows .ico at build time.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 512;
const SS = 2; // supersampling per axis for smooth edges

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function mix(a, b, t) {
  return a + (b - a) * t;
}
function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
function roundedRectDist(x, y, halfW, halfH, r) {
  const qx = Math.abs(x) - halfW + r;
  const qy = Math.abs(y) - halfH + r;
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}

// Capsule centred at (cx, cy), rotated by `angle`, with half length `halfLen` and radius `radius`.
function capsuleDist(x, y, cx, cy, angle, halfLen, radius) {
  const dx = x - cx;
  const dy = y - cy;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  const qx = Math.max(Math.abs(lx) - halfLen, 0);
  return { dist: Math.hypot(qx, ly) - radius, lx: lx };
}

function shade(x, y) {
  // Returns [r, g, b, a] in 0..255 for one sample point.
  const half = SIZE / 2;
  const bgDist = roundedRectDist(x - half, y - half, half - 6, half - 6, 112);
  const bgAlpha = 1 - smoothstep(-1.2, 1.2, bgDist);

  // Blue background with a soft top-to-bottom gradient.
  const t = clamp(y / SIZE, 0, 1);
  let r = mix(79, 29, t);
  let g = mix(141, 78, t);
  let b = mix(247, 216, t);

  if (bgAlpha <= 0) return [0, 0, 0, 0];

  // Drop shadow under the capsule.
  const shadow = capsuleDist(x, y - 18, half, half, -0.62, 112, 68).dist;
  const shadowAlpha = 0.32 * (1 - smoothstep(-10, 26, shadow));
  r *= 1 - shadowAlpha;
  g *= 1 - shadowAlpha;
  b *= 1 - shadowAlpha;

  // Capsule: white left half, light blue right half, thin gap in the middle.
  const cap = capsuleDist(x, y, half, half, -0.62, 112, 68);
  const capAlpha = 1 - smoothstep(-1.2, 1.2, cap.dist);
  if (capAlpha > 0) {
    const seam = 1 - smoothstep(4, 7.5, Math.abs(cap.lx));
    let cr = 255;
    let cg = 255;
    let cb = 255;
    if (cap.lx > 0) {
      cr = 214;
      cg = 231;
      cb = 255;
    }
    // Seam shows the blue background through the capsule.
    r = mix(mix(r, cr, capAlpha), r, seam * capAlpha);
    g = mix(mix(g, cg, capAlpha), g, seam * capAlpha);
    b = mix(mix(b, cb, capAlpha), b, seam * capAlpha);
  }

  // Small white highlight dot in the upper right, like a calendar marker.
  const dotDist = Math.hypot(x - 392, y - 120) - 20;
  const dotAlpha = 1 - smoothstep(-1.2, 1.2, dotDist);
  r = mix(r, 255, dotAlpha * 0.9);
  g = mix(g, 255, dotAlpha * 0.9);
  b = mix(b, 255, dotAlpha * 0.9);

  return [r, g, b, bgAlpha * 255];
}

function render() {
  const rgba = Buffer.alloc(SIZE * SIZE * 4);
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const p = shade(px + (sx + 0.5) / SS, py + (sy + 0.5) / SS);
          r += p[0] * p[3];
          g += p[1] * p[3];
          b += p[2] * p[3];
          a += p[3];
        }
      }
      const n = SS * SS;
      const alpha = a / n;
      const i = (py * SIZE + px) * 4;
      if (alpha > 0) {
        rgba[i] = Math.round(clamp(r / a, 0, 255));
        rgba[i + 1] = Math.round(clamp(g / a, 0, 255));
        rgba[i + 2] = Math.round(clamp(b / a, 0, 255));
      }
      rgba[i + 3] = Math.round(clamp(alpha, 0, 255));
    }
  }
  return rgba;
}

// ---------- minimal PNG writer ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const outDir = path.join(__dirname, '..', 'build');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'icon.png');
fs.writeFileSync(outFile, encodePng(SIZE, SIZE, render()));
console.log('Wrote ' + outFile);
