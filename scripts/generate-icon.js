'use strict';

const fs = require('node:fs');
const path = require('node:path');

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function renderIconPixels(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = size * 0.22;
  const border = Math.max(2, size * 0.085);

  function insideRoundedRect(x, y, pad, r) {
    const min = pad;
    const max = size - 1 - pad;
    if (x < min || x > max || y < min || y > max) return false;
    const cx = x < min + r ? min + r : x > max - r ? max - r : x;
    const cy = y < min + r ? min + r : y > max - r ? max - r : y;
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= r * r;
  }

  function isGlyphM(nx, ny) {
    if (ny < 0.25 || ny > 0.76) return false;
    if (nx >= 0.22 && nx <= 0.34) return true;
    if (nx >= 0.66 && nx <= 0.78) return true;
    const leftDiagY = 0.25 + ((nx - 0.28) / 0.22) * 0.30;
    if (nx >= 0.28 && nx <= 0.50 && Math.abs(ny - leftDiagY) <= 0.075) return true;
    const rightDiagY = 0.25 + ((0.72 - nx) / 0.22) * 0.30;
    if (nx >= 0.50 && nx <= 0.72 && Math.abs(ny - rightDiagY) <= 0.075) return true;
    return false;
  }

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const inOuter = insideRoundedRect(x, y, 0, radius);
      if (!inOuter) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
        continue;
      }

      const t = (x + y) / (2 * (size - 1));
      const inInner = insideRoundedRect(x, y, border, Math.max(1, radius - border * 0.7));
      const nx = x / (size - 1);
      const ny = y / (size - 1);

      let r;
      let g;
      let b;
      if (!inInner) {
        // Blazing neon crimson -> scarlet border
        r = 255;
        g = lerp(18, 64, t);
        b = lerp(52, 92, t);
      } else if (isGlyphM(nx, ny)) {
        // Hot neon red emblem
        r = 255;
        g = lerp(38, 102, t);
        b = lerp(66, 118, t);
      } else {
        // Deep obsidian crimson-black interior
        r = lerp(16, 30, t);
        g = lerp(5, 8, t);
        b = lerp(9, 15, t);
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }

  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);

  const xorPixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const srcRow = size - 1 - y;
    for (let x = 0; x < size; x += 1) {
      const s = (srcRow * size + x) * 4;
      const d = (y * size + x) * 4;
      xorPixels[d] = rgba[s + 2];
      xorPixels[d + 1] = rgba[s + 1];
      xorPixels[d + 2] = rgba[s];
      xorPixels[d + 3] = rgba[s + 3];
    }
  }

  const maskRowBytes = Math.ceil(size / 32) * 4;
  const andMask = Buffer.alloc(maskRowBytes * size);
  for (let y = 0; y < size; y += 1) {
    const srcRow = size - 1 - y;
    for (let x = 0; x < size; x += 1) {
      const alpha = rgba[(srcRow * size + x) * 4 + 3];
      if (alpha === 0) {
        const byteIdx = y * maskRowBytes + Math.floor(x / 8);
        andMask[byteIdx] |= 0x80 >> (x % 8);
      }
    }
  }

  return Buffer.concat([header, xorPixels, andMask]);
}

function buildMultiSizeIco(sizes) {
  const images = sizes.map((size) => ({ size, data: renderIconPixels(size) }));
  const iconDir = Buffer.alloc(6);
  iconDir.writeUInt16LE(0, 0);
  iconDir.writeUInt16LE(1, 2);
  iconDir.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + images.length * 16;
  for (const img of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(img.size >= 256 ? 0 : img.size, 0);
    entry.writeUInt8(img.size >= 256 ? 0 : img.size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(img.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += img.data.length;
  }

  return Buffer.concat([iconDir, ...entries, ...images.map((i) => i.data)]);
}

function main() {
  const outPath = path.resolve(__dirname, '..', 'desktop', 'MaxTek.Desktop', 'Assets', 'maxtek.ico');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const ico = buildMultiSizeIco([16, 32, 48, 64, 128]);
  fs.writeFileSync(outPath, ico);
  console.log(`Generated Neon Red icon at ${outPath} (${ico.length} bytes)`);
}

if (require.main === module) {
  main();
}

module.exports = { buildMultiSizeIco };
