'use strict';
// 自检用的四张合成壁纸（红 / 绿森林 / 白 / 黑）：零外部素材、零三方依赖，
// 用 zlib 手写 PNG（与 scripts/gen-icon.js 同一套无依赖写法）。
// 用途：SMOKE_GLASSWALL 走真实壁纸链路（config.wallpaper → matetv-wallpaper:// 协议 →
// 渲染层重挂壁纸并重新采样亮度），验证玻璃材质在不同亮度/饱和度壁纸下的通透感，
// 以及 body.wall-light / body.wall-top-light 的文字自适应是否真的生效。
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const W = 1280, H = 720;

// 固定种子的伪随机（保证每次生成的壁纸完全一致，截图可比对）
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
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

// 8bit RGB（color type 2），每行前置 filter byte 0
function writePng(file, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(H * (W * 3 + 1));
  for (let y = 0; y < H; y++) rgb.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]));
}

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
const mix = (a, b, t) => a + (b - a) * t;

// 对角线渐变 + 径向暖光 + 细噪点
function gradientWall(a, b, glow, glowAt, seed, grain) {
  const px = Buffer.alloc(W * H * 3);
  const r = rng(seed);
  const gx = glowAt[0] * W, gy = glowAt[1] * H, gr = glowAt[2] * W;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = (x / W * 0.55 + y / H * 0.45);
      let rr = mix(a[0], b[0], t), gg = mix(a[1], b[1], t), bb = mix(a[2], b[2], t);
      const d = Math.hypot(x - gx, y - gy) / gr;
      const k = Math.max(0, 1 - d) ** 2 * glow;
      rr += (glow > 0 ? 255 - rr : 0) * k; gg += (glow > 0 ? 240 - gg : 0) * k; bb += (glow > 0 ? 230 - bb : 0) * k;
      const i = (y * W + x) * 3;
      px[i] = clamp(rr + (r() - 0.5) * grain);
      px[i + 1] = clamp(gg + (r() - 0.5) * grain);
      px[i + 2] = clamp(bb + (r() - 0.5) * grain);
    }
  }
  return px;
}

// 森林：深绿底 + 随机叶片色块（层次靠亮度差，磨砂后能明显看出模糊）
function forestWall(seed) {
  const px = gradientWall([12, 30, 16], [30, 62, 30], 0, [0.5, 0.5, 1], seed, 6);
  const r = rng(seed ^ 0x9e3779b9);
  for (let i = 0; i < 2600; i++) {
    const cx = r() * W, cy = r() * H;
    const rad = 4 + r() * 26;
    const tone = r();
    const cr = 26 + tone * 70, cg = 62 + tone * 96, cb = 24 + tone * 44;
    const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(W - 1, Math.ceil(cx + rad));
    const y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(H - 1, Math.ceil(cy + rad));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x - cx, y - cy) / rad;
        if (d > 1) continue;
        const a = (1 - d) * 0.85;
        const j = (y * W + x) * 3;
        px[j] = clamp(mix(px[j], cr, a));
        px[j + 1] = clamp(mix(px[j + 1], cg, a));
        px[j + 2] = clamp(mix(px[j + 2], cb, a));
      }
    }
  }
  return px;
}

// 一次性写出四张壁纸，返回 { 名称: 文件路径 }
function writeWallpapers(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  const put = (name, px) => {
    const file = path.join(dir, name + '.png');
    writePng(file, px);
    out[name] = file;
  };
  put('red', gradientWall([104, 14, 22], [188, 44, 40], 0.22, [0.25, 0.3, 0.7], 11, 8));
  put('green', forestWall(23));
  put('white', gradientWall([252, 252, 253], [232, 236, 243], 0, [0.5, 0.5, 1], 37, 4));
  put('black', gradientWall([6, 6, 10], [22, 20, 38], 0, [0.5, 0.5, 1], 51, 4));
  return out;
}

module.exports = { writeWallpapers, W, H };
