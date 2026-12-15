// 一次性素材加工：从自备的 HarmonyOSIcons.sketch 导出页提取图标矢量 → renderer/js/hmos-icons.js
// 用法：node tools/extract-hmos-icons.js <sketch-pages-dir> [output-js]
// sketch path points → SVG cubic bezier；坐标递归累加父组偏移；fill 统一 currentColor
const fs = require('fs');
const path = require('path');

const pagesDir = process.argv[2] || process.env.HMOS_ICON_PAGES;
if (!pagesDir || !fs.existsSync(pagesDir)) {
  console.error('请提供 Sketch 导出页目录（或通过 HMOS_ICON_PAGES 指定）。该素材不随仓库分发。');
  process.exit(1);
}
const outFile = process.argv[3] || path.join(__dirname, '..', 'renderer', 'js', 'hmos-icons.js');

const WANT = {
  search: 'ic_public_search',
  wlan: 'ic_public_wlan',
  settings: 'ic_public_settings',
  message: 'ic_public_message',
  contacts: 'ic_public_contacts', // 官方「个人」人形（状态栏头像按钮）
  comments_filled: 'ic_public_comments_filled', // 官方「消息」气泡实心款（状态栏通知中心按钮）
  play: 'ic_public_play',
  appstore: 'ic_public_appstore',
  view_grid: 'ic_public_view_grid', // 官方「全部应用」宫格字形（2×2 圆角方块）
  close: 'ic_public_close',
  add: 'ic_public_add',
  folder: 'ic_public_folder',
  delete: 'ic_public_delete',
  more: 'ic_public_more',
  refresh: 'ic_public_refresh',
  arrow_left: 'ic_public_arrow_left',
  arrow_right: 'ic_public_arrow_right',
  bt: 'ic_controlcenter_bluetooth_filled',
  wlan_f: 'ic_controlcenter_wlan_filled',
  bright_plus: 'ic_controlcenter_brightness_plus',
  bright_reduce: 'ic_controlcenter_brightness_reduce',
  eye: 'ic_controlcenter_eyeconfort_filled',
  dark: 'ic_controlcenter_dark_filled',
  allread: 'ic_message_allread',
};

const pt = (s) => { const m = /{(-?[\d.]+), (-?[\d.]+)}/.exec(s || ''); return m ? [parseFloat(m[1]), parseFloat(m[2])] : [0, 0]; };

function pathD(layer, ox, oy) {
  const pts = layer.points || [];
  if (!pts.length) return '';
  const w = layer.frame ? layer.frame.width : 24;
  const h = layer.frame ? layer.frame.height : 24;
  const P = pts.map(p => ({ p: pt(p.point), cf: pt(p.curveFrom), ct: pt(p.curveTo), hf: !!p.hasCurveFrom, ht: !!p.hasCurveTo }));
  const f = (v) => +v.toFixed(2);
  const X = (p) => f(p[0] * w + ox), Y = (p) => f(p[1] * h + oy);
  let d = `M${X(P[0].p)} ${Y(P[0].p)}`;
  const seg = (a, b) => (a.hf || b.ht) ? `C${X(a.cf)} ${Y(a.cf)} ${X(b.ct)} ${Y(b.ct)} ${X(b.p)} ${Y(b.p)}` : `L${X(b.p)} ${Y(b.p)}`;
  for (let i = 1; i < P.length; i++) d += seg(P[i - 1], P[i]);
  if (layer.isClosed) { d += seg(P[P.length - 1], P[0]) + 'Z'; }
  return d;
}

function collect(layer, ox, oy, ds) {
  const x = ox + (layer.frame ? layer.frame.x : 0);
  const y = oy + (layer.frame ? layer.frame.y : 0);
  if (layer._class === 'shapePath' || layer._class === 'path') {
    const d = pathD(layer, x, y);
    if (d) ds.push(d);
  }
  (layer.layers || []).forEach(c => collect(c, x, y, ds));
}

const masters = {};
const walk = (l) => { if (l._class === 'symbolMaster') masters[(l.name || '').trim()] = l; (l.layers || []).forEach(walk); };
for (const f of fs.readdirSync(pagesDir)) {
  if (!f.endsWith('.json')) continue;
  walk(JSON.parse(fs.readFileSync(path.join(pagesDir, f), 'utf8')));
}

const out = {};
for (const [key, name] of Object.entries(WANT)) {
  const m = masters[name];
  if (!m) { console.warn('missing', name); continue; }
  const ds = [];
  (m.layers || []).forEach(c => collect(c, 0, 0, ds));
  const w = Math.round(m.frame.width), h = Math.round(m.frame.height);
  out[key] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" fill="currentColor"><path fill-rule="evenodd" d="${ds.join('')}"/></svg>`;
}
const js = '// 官方 HarmonyOS 图标（HarmonyOSIcons.sketch 提取，currentColor 单色）\nexport const HMOS_ICONS = ' + JSON.stringify(out, null, 2) + ';\n';
fs.writeFileSync(outFile, js);
console.log('extracted:', Object.keys(out).join(', '));