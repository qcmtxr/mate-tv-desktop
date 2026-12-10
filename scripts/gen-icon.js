// Generate the application icon resources with no external dependencies.
//
//   node scripts/gen-icon.js                 -> assets/tray.ico, assets/tray.png,
//                                              build/icon.ico, build/icon.png
//   node scripts/gen-icon.js 256 out.png    -> single PNG (legacy/manual use)
//
// Every ICO frame is drawn independently at its own pixel size (analytic
// anti-aliased rounded rect), so Windows can pick a native 16/24/32/48/256
// frame instead of scaling one 32x32 bitmap up on high-DPI displays.

const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const ROOT = path.join(__dirname, '..');

// Signed distance to a rounded box centred at the origin.
function sdRoundBox(px, py, halfW, halfH, r) {
  const qx = Math.abs(px) - halfW + r;
  const qy = Math.abs(py) - halfH + r;
  const ax = Math.max(qx, 0), ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}
const saturate = (v) => Math.max(0, Math.min(1, v));

function pixels(S) {
  const px = Buffer.alloc(S * S * 4);
  // Normalised design constants (fraction of the icon size).
  const radius = 0.22;
  const border = Math.max(1.0 / S, 0.075);
  const half = 0.5 - 1.0 / S; // one transparent pixel of breathing room
  const aa = 1.0 / S;         // ~1px anti-alias band in normalised units

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const nx = (x + 0.5) / S - 0.5;
      const ny = (y + 0.5) / S - 0.5;
      const sd = sdRoundBox(nx, ny, half, half, radius);
      const cover = saturate(0.5 - sd / aa);
      if (cover <= 0) continue;

      // Purple rim on the outside, dark glass inside.
      const rim = saturate((sd + border) / aa) * cover;
      const bg = [24, 22, 38];
      const edge = [168, 120, 255];
      const mix = (a, b, t) => a + (b - a) * t;
      px[i] = Math.round(mix(bg[0], edge[0], rim));
      px[i + 1] = Math.round(mix(bg[1], edge[1], rim));
      px[i + 2] = Math.round(mix(bg[2], edge[2], rim));
      px[i + 3] = Math.round(cover * 255);
    }
  }
  return px;
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = c ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function png(S) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const src = pixels(S);
  const raw = Buffer.alloc(S * (S * 4 + 1));
  for (let y = 0; y < S; y++) src.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ICO with PNG-compressed frames (Vista+ / Chromium / Electron all support it).
function ico(sizes) {
  const frames = sizes.map((s) => ({ s, data: png(s) }));
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(frames.length, 4);
  const dir = Buffer.alloc(16 * frames.length);
  let offset = 6 + dir.length;
  frames.forEach((f, i) => {
    const o = i * 16;
    dir[o] = f.s >= 256 ? 0 : f.s;
    dir[o + 1] = f.s >= 256 ? 0 : f.s;
    dir[o + 2] = 0; dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4);   // planes
    dir.writeUInt16LE(32, o + 6);  // bit count
    dir.writeUInt32LE(f.data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += f.data.length;
  });
  return Buffer.concat([head, dir, ...frames.map((f) => f.data)]);
}

function write(rel, data) {
  const out = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, data);
  console.log(`${rel}  ${data.length} bytes`);
}

if (process.argv[2] && /^\d+$/.test(process.argv[2])) {
  const S = parseInt(process.argv[2], 10);
  const out = process.argv[3] ? path.resolve(process.argv[3]) : path.join(ROOT, 'assets', 'tray.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, png(S));
  console.log(`wrote ${out} (${S}x${S})`);
} else {
  const multi = ico(SIZES);
  write('assets/tray.ico', multi);
  write('assets/tray.png', png(256)); // fallback / generic use
  write('build/icon.ico', multi);     // electron-builder win.icon
  write('build/icon.png', png(256));  // keep the documented PNG entry point
}
