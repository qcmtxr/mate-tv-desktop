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

// 图标：宣纸底 + 地雷复 ䷗（冬至一阳来复）六爻 —— 极简，只留一卦
function pixels(S) {
  const px = Buffer.alloc(S * S * 4);
  const radius = 0.225;
  const half = 0.5 - 0.8 / S;
  const aa = 1.0 / S;
  const mix = (a, b, t) => a + (b - a) * t;
  const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  // 复卦六爻（下标 0 = 初爻最下）：初九一阳，其上五阴
  // 线条按小尺寸可读性加粗：16px 下每爻约 1px 粗、间距约 1.6px，不会糊成一片白
  const YIN = [0, 1, 1, 1, 1, 1];
  const BAR_HW = 0.24, BAR_HH = 0.031, GAP = 0.036;
  const SEG_HW = (BAR_HW - GAP) / 2;
  const PITCH = 0.098, CY0 = 0.245;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const nx = (x + 0.5) / S - 0.5;
      const ny = (y + 0.5) / S - 0.5;
      const sd = sdRoundBox(nx, ny, half, half, radius);
      const cover = saturate(0.5 - sd / aa);
      if (cover <= 0) continue;

      // 宣纸底：暖米色，比纯白略深，白底查看器里也能看出图标轮廓
      const t = saturate((nx + ny + 1) * 0.5);
      let R = mix(243, 230, t), G = mix(233, 215, t), B = mix(212, 188, t);
      const grain = (hash(nx * 120 + 1.7, ny * 120 + 4.3) - 0.5) * 4;
      R += grain; G += grain; B += grain;

      // 复卦六爻：初九一阳朱砂，其上五阴墨色
      for (let l = 0; l < 6; l++) {
        const cy = CY0 - l * PITCH;
        if (!YIN[l]) {
          const d = sdRoundBox(nx, ny - cy, BAR_HW, BAR_HH, BAR_HH * 0.9);
          const m = saturate(0.5 - d / aa);
          if (m > 0) { R = mix(R, 194, m); G = mix(G, 56, m); B = mix(B, 42, m); }
        } else {
          for (const sgn of [-1, 1]) {
            const d = sdRoundBox(nx - sgn * (GAP + SEG_HW), ny - cy, SEG_HW, BAR_HH, BAR_HH * 0.9);
            const m = saturate(0.5 - d / aa) * 0.92;
            if (m > 0) { R = mix(R, 38, m); G = mix(G, 35, m); B = mix(B, 33, m); }
          }
        }
      }

      // 纸边压暗：浅色图标在白色背景上也有清晰边界
      const edge = saturate(1 - Math.abs(sd + 0.012) / 0.016) * 0.14;
      if (edge > 0) { R = mix(R, 110, edge); G = mix(G, 88, edge); B = mix(B, 60, edge); }

      px[i] = Math.round(saturate(R / 255) * 255);
      px[i + 1] = Math.round(saturate(G / 255) * 255);
      px[i + 2] = Math.round(saturate(B / 255) * 255);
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
