// 一次性素材加工：把自备的 HarmonyOS Sans 字体包复制进 renderer/fonts/
// 用法：node tools/fuse-assets.js <font-dir> [semibold-ttf]
//
// 字体包不随本仓库分发。CSS 融合（字重映射 / Service Widget 卡片规格）已于
// 2026-12-09 固化进 renderer/css/style.css，本脚本不再改动任何样式，可安全重复运行。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const src = process.argv[2] || process.env.HARMONY_FONT_DIR;
if (!src || !fs.existsSync(src)) {
  console.error('请提供字体包目录（或通过 HARMONY_FONT_DIR 指定）。该素材不随仓库分发。');
  process.exit(1);
}

const fontsDir = path.join(ROOT, 'renderer', 'fonts');
fs.mkdirSync(fontsDir, { recursive: true });
for (const w of ['Thin', 'Light', 'Regular', 'Medium', 'Bold', 'Black']) {
  fs.copyFileSync(path.join(src, `HarmonyOS_Sans_SC_${w}.ttf`), path.join(fontsDir, `HarmonyOS_Sans_SC_${w}.ttf`));
}
fs.copyFileSync(path.join(src, 'LICENSE.txt'), path.join(fontsDir, 'LICENSE.txt'));

const semibold = process.argv[3] || path.join(src, 'HarmonyOS_Sans_SC_Semibold.ttf');
if (fs.existsSync(semibold)) fs.copyFileSync(semibold, path.join(fontsDir, 'HarmonyOS_Sans_SC_Semibold.ttf'));

console.log('fonts:', fs.readdirSync(fontsDir).join(', '));
