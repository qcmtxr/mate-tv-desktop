// UI 组装与交互：首页+拓展页 / 光点指示 / 滑动切页 / Dock与文件夹自定义 / 使用历史
import { startClock, fetchWeather, loadApps, launch, loadWallpaper } from './data.js';
import { HMOS_ICONS } from './hmos-icons.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const icon = (n) => HMOS_ICONS[n] || '';

// 官方图标注入（HarmonyOSIcons.sketch 提取）
function applyIcons() {
  const set = (sel, n) => { const el = $(sel); if (el) el.innerHTML = icon(n); };
  set('#btn-search', 'search');
  set('#btn-network', 'wlan');
  const ctl = $('#btn-control');
  if (ctl) ctl.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2.2"/><circle cx="8" cy="16" r="2.2"/></svg>';
  const nf = $('#btn-notif');
  if (nf) nf.innerHTML = icon('message') + '<span id="notif-badge" class="badge" hidden></span>';
  set('#hs-play', 'play');
  set('#drawer-close', 'close');
  set('#settings-close', 'close');
  set('#control-close', 'close');
  set('#notif-close', 'close');
  set('#notif-clear', 'allread');
  $$('[data-ico]').forEach(el => { el.innerHTML = icon(el.dataset.ico); });
  const search = $('#drawer-search');
  if (search) {
    const svg = icon('search').replace('currentColor', '#1c1d24');
    search.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }
}
applyIcons();

// Toast（Vision 胶囊提示组件）
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => { t.hidden = true; }, 260);
  }, 1800);
}

// ---------- 全局 TV 交互内核 ----------
// 官方依据（华为消费者业务支持文档）：
//  · zh-cn16064481 桌面介绍：在应用图标长按遥控器确认键后拖动到任意位置松开 = 整理桌面；
//    桌面空白处长按确认键 = 进入编辑页面（卡片 / 壁纸入口）
//  · zh-cn16068012：MateTV 系列需长按 OK 键「超过 800ms」才触发拖拽
//  · zh-cn16068011：长按出现选择菜单后须松开 OK 键；按住不放直接移动会触发拖拽使菜单消失
//  · zh-cn16064473：确认键短按=选择，长按=编辑菜单，菜单键长按=控制中心
// 桌面等价映射：指针按住 800ms = OK 键长按；右键 = 菜单键；Enter/Space 长按 = 确认键长按
const LONG_MS = 800;      // 官方拖拽阈值
const PRESS_TOL = 10;     // 长按判定前允许的抖动
const DRAG_TOL = 8;       // 整理态下进入拖拽的位移

let menuEl = null, menuIdx = -1;
let organizing = false;   // 整理模式（TV 编辑页面）
let press = null;         // 当前按压会话（指针 OK 键）
let dragSess = null;      // 拖拽会话
let clickGuard = null;    // 长按后抑制误触 click
let keyHold = null;       // 键盘确认键长按
let lastDragTs = 0;       // 拖拽结束后短暂屏蔽切页手势

const PANEL_SEL = '#ctx-menu, #mini-prompt, #drawer, #folder-pop, #settings, #control-pop, #notif-pop, #organize-bar, #toast';
function isBlankTarget(t) {
  if (!(t instanceof Element)) return false;
  if (t.closest(PANEL_SEL)) return false;
  return !t.closest('button, input, select, textarea, label, a, [data-tv-menu], .card, [data-home], .ext-cell, .dock-item');
}
function menuEvent(el) {
  const r = el.getBoundingClientRect();
  return {
    clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.bottom - 6),
    target: el, preventDefault() {}, stopPropagation() {}, synthetic: true,
  };
}
function guardClick(el) { clickGuard = { el, until: performance.now() + 700 }; }
function activateTv(el) {
  const t = el.classList?.contains('ext-cell') ? (el.querySelector('.ext-app') || el) : el;
  t.click?.();
}

function closeMenu() {
  if (menuEl) { menuEl.remove(); menuEl = null; }
  menuIdx = -1;
}
function showMenu(x, y, items, opts = {}) {
  closeMenu(); closeControl(); closeNotifs(); closeMenuOnlyOthers();
  const m = document.createElement('div');
  m.id = 'ctx-menu';
  m.setAttribute('role', 'menu');
  if (opts.title) {
    const h = document.createElement('div');
    h.className = 'menu-head';
    const t = document.createElement('div');
    t.className = 'menu-title'; t.textContent = opts.title;
    h.appendChild(t);
    if (opts.desc) { const d = document.createElement('div'); d.className = 'menu-desc'; d.textContent = opts.desc; h.appendChild(d); }
    m.appendChild(h);
  }
  const list = [...items];
  if (opts.organize !== false) {
    list.push({ sep: true }, {
      label: organizing ? '完成整理' : '整理桌面',
      ico: organizing ? 'allread' : 'more',
      fn: () => organizing ? exitOrganize() : enterOrganize(),
    });
  }
  for (const it of list) {
    if (it.sep) { const s = document.createElement('div'); s.className = 'menu-sep'; m.appendChild(s); continue; }
    const b = document.createElement('button');
    b.className = 'menu-item' + (it.danger ? ' danger' : '');
    b.setAttribute('role', 'menuitem');
    b.innerHTML = `<span class="menu-ico">${icon(it.ico || 'more')}</span><span></span>`;
    b.lastElementChild.textContent = it.label;
    if (it.key) { const k = document.createElement('span'); k.className = 'menu-key'; k.textContent = it.key; b.appendChild(k); }
    b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); it.fn && it.fn(); });
    b.addEventListener('pointerenter', () => { menuIdx = [...m.querySelectorAll('.menu-item')].indexOf(b); });
    m.appendChild(b);
  }
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(Math.max(8, x), innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(Math.max(8, y), innerHeight - r.height - 8) + 'px';
  menuEl = m;
  menuIdx = opts.safe ? Math.max(0, m.querySelectorAll('.menu-item').length - 1) : 0;
  [...m.querySelectorAll('.menu-item')][menuIdx]?.focus({ preventScroll: true }); // 遥控器焦点默认落在首项（危险确认默认取消）
}
// 原生 confirm 的 TV 风格替代：列表式确认菜单（方向键上下 + 确认键 / Esc 返回）
function showConfirm(x, y, { title = '请确认', desc = '', ok = '确定', danger = false, fn }) {
  showMenu(x, y, [
    { label: ok, ico: danger ? 'delete' : 'allread', danger, fn },
    { label: '取消', ico: 'close', fn: () => {} },
  ], { title, desc, organize: false, safe: true });
}
function closeMenuOnlyOthers() {
  $('#ai-pop2')?.setAttribute('hidden', '');
  $('#drawer').hidden = true; pickTarget = null;
  $('#folder-pop').hidden = true;
}
function handleMenuKey(e) {
  if (!menuEl) return false;
  const items = [...menuEl.querySelectorAll('.menu-item')];
  if (!items.length) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); e.stopPropagation();
    const n = items.length;
    menuIdx = ((menuIdx + (e.key === 'ArrowDown' ? 1 : -1)) % n + n) % n;
    items[menuIdx].focus(); return true;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault(); e.stopPropagation();
    items[Math.max(0, menuIdx)]?.click(); return true;
  }
  if (e.key === 'Escape' || e.key === 'ArrowLeft') {
    e.preventDefault(); e.stopPropagation(); closeMenu(); return true;
  }
  return false;
}

// 长按绑定改为全局委托：DOM 重建后无需重新挂监听，右键/键盘共用同一入口
function bindLongPress(el, handler) {
  if (!el) return;
  el.dataset.tvMenu = '1';
  el.__tvMenu = handler;
}
function fireMenu(el, e) {
  if (el?.__tvMenu) el.__tvMenu(e || menuEvent(el));
  else showBlankMenu(e?.clientX ?? innerWidth / 2, e?.clientY ?? innerHeight / 2);
}

// ---------- 整理模式（TV 编辑页面） ----------
function enterOrganize(quiet = false) {
  if (dockEdit) { dockEdit = false; buildDock(); } // 与旧 Dock 编辑态互斥
  if (organizing) return;
  organizing = true;
  document.body.classList.add('organizing');
  $('#organize-bar').hidden = false;
  if (!quiet) toast('整理桌面 · 拖动图标调整位置，松开自动保存');
}
function exitOrganize(quiet = false) {
  if (!organizing) return;
  organizing = false;
  document.body.classList.remove('organizing');
  $('#organize-bar').hidden = true;
  closeMenu();
  if (!quiet) toast('桌面布局已保存');
}
function restoreAllCards() {
  removedCards = [];
  window.desktop.setSetting('removedCards', []);
  applyRemovedCards();
  toast('已恢复全部卡片');
}
// 桌面空白菜单：整理桌面 / 卡片 / 壁纸 / 拓展屏 / 设置 / 恢复卡片 / 原桌面
function showBlankMenu(x, y) {
  const items = [
    { label: organizing ? '完成整理' : '整理桌面', ico: organizing ? 'allread' : 'more',
      fn: () => organizing ? exitOrganize() : enterOrganize() },
    { sep: true },
    { label: '添加卡片 / 应用', ico: 'add', fn: () => openDrawer(currentExt() ? 'page' : 'folder') },
    { label: '更换壁纸…', ico: 'folder', fn: () => window.desktop.pickWallpaper() },
    { label: '新建拓展屏', ico: 'appstore', fn: () => addExtPage() },
    { label: '桌面设置', ico: 'settings', fn: () => openSettings() },
  ];
  if (removedCards.length) items.push({ sep: true }, { label: '恢复已删卡片', ico: 'refresh', fn: restoreAllCards });
  items.push({ sep: true }, { label: '显示原桌面', ico: 'close', fn: () => window.desktop.showOriginalDesktop() });
  showMenu(x, y, items, {
    title: '桌面',
    desc: organizing ? '拖动图标调整位置 · 松开自动保存 · Esc 完成' : '长按确认键 / 右键打开编辑菜单',
    organize: false,
  });
}

// ---------- 拖拽排序（iOS 式：浮起 ghost + 占位让位 + 跨区移动） ----------
// 各区域只暴露顺序读写，拖拽引擎不关心具体渲染与持久化细节
const SORT_ZONES = {
  dock: { max: 5, label: 'Dock 常用区',
    get() { materializeDock(); return dockApps.slice(); },
    set(a) { dockApps = a; saveDock(); } },
  folder: { max: 9, label: '常用文件夹',
    get() { materializeFolder(); return folderList.slice(); },
    set(a) { folderList = a; window.desktop.setSetting('folderApps', a); } },
  ext: { label: '拓展屏',
    get() { return currentExt() ? currentExt().apps.slice() : null; },
    set(a) { const p = currentExt(); if (p) { p.apps = a; savePages(); } } },
  wide: { label: '影视宽卡',
    get() { materializeVideoOrder(); return videoOrder.slice(); },
    set(a) { videoOrder = a; window.desktop.setSetting('videoApps', a); } },
  recent: { readonly: true, label: '最近使用' },
};
function rebuildDesktop() { buildDock(); buildHome(); if (currentExt()) renderExt(); }
function stageScale() {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s')) || 1;
}
function startDrag(el, ev) {
  if (!el || !el.dataset.path || dragSess) return;
  const r = el.getBoundingClientRect();
  const s = stageScale();
  const ph = document.createElement('div');
  ph.className = 'sort-placeholder';
  ph.style.width = (r.width / s) + 'px';   // 舞台内 CSS px 需反缩放
  ph.style.height = (r.height / s) + 'px';
  el.parentNode.insertBefore(ph, el);
  // ghost 提到 body（不受舞台 zoom 影响），并固化内部图标尺寸
  const tileSizes = [...el.querySelectorAll('.tile')].map(t => {
    const tr = t.getBoundingClientRect();
    return [t, tr.width, tr.height];
  });
  document.body.appendChild(el);
  for (const [t, w, h] of tileSizes) { t.style.width = w + 'px'; t.style.height = h + 'px'; }
  el.classList.add('sort-dragging');
  Object.assign(el.style, {
    position: 'fixed', left: r.left + 'px', top: r.top + 'px',
    width: r.width + 'px', height: r.height + 'px', zIndex: '60', margin: '0',
  });
  dragSess = {
    el, ph, path: el.dataset.path,
    srcZone: el.closest('[data-sort-zone]')?.dataset.sortZone || null,
    ox: ev.clientX - r.left, oy: ev.clientY - r.top, hit: null,
  };
  document.body.classList.add('sorting');
  guardClick(el);
  moveDrag(ev);
}
function placePlaceholder(zone, x, y) {
  const d = dragSess; if (!d) return;
  const items = [...zone.children].filter(c => c.dataset.path && c !== d.el && c !== d.ph);
  if (!items.length) { if (d.ph.parentNode !== zone || d.ph !== zone.firstChild) zone.insertBefore(d.ph, zone.firstChild); return; }
  let best = null, bestDist = Infinity;
  for (const it of items) {
    const r = it.getBoundingClientRect();
    const dist = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
    if (dist < bestDist) { bestDist = dist; best = it; }
  }
  const r = best.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const after = Math.abs(y - cy) / Math.max(r.height, 1) > Math.abs(x - cx) / Math.max(r.width, 1) ? y > cy : x > cx;
  let ref = after ? best.nextSibling : best;
  if (ref === null) ref = [...zone.children].find(c => !c.dataset.path) || null; // 「添加」键恒在末尾
  if (ref === d.ph) return;
  if (d.ph.parentNode !== zone || d.ph.nextSibling !== ref) zone.insertBefore(d.ph, ref);
}
function moveDrag(ev) {
  const d = dragSess; if (!d) return;
  d.el.style.left = (ev.clientX - d.ox) + 'px';
  d.el.style.top = (ev.clientY - d.oy) + 'px';
  let hit = null;
  for (const z of document.querySelectorAll('[data-sort-zone]')) {
    if (!z.getClientRects().length) continue;
    const r = z.getBoundingClientRect();
    if (ev.clientX >= r.left - 22 && ev.clientX <= r.right + 22 && ev.clientY >= r.top - 22 && ev.clientY <= r.bottom + 22) { hit = z; break; }
  }
  if (!hit) return;
  if (d.hit && d.hit !== hit) d.hit.classList.remove('sort-target');
  d.hit = hit; hit.classList.add('sort-target');
  placePlaceholder(hit, ev.clientX, ev.clientY);
}
function finishDrag() {
  const d = dragSess; if (!d) return;
  dragSess = null;
  lastDragTs = performance.now();
  d.hit?.classList.remove('sort-target');
  document.body.classList.remove('sorting');
  const zoneEl = d.ph.parentElement;
  const zoneId = zoneEl?.closest('[data-sort-zone]')?.dataset.sortZone || d.srcZone;
  d.ph.replaceWith(d.el);
  d.el.classList.remove('sort-dragging', 'tv-pressing');
  d.el.removeAttribute('style');
  const def = SORT_ZONES[zoneId];
  if (!def || def.readonly) {
    if (def?.readonly) toast('「最近使用」按时间自动排列，可拖到其他区域');
    rebuildDesktop(); return;
  }
  const order = [...(zoneEl?.querySelectorAll(':scope > [data-path]') || [])].map(x => x.dataset.path);
  const desired = [...new Set(order)];
  if (def.max && desired.length > def.max) { toast(`「${def.label}」最多 ${def.max} 个`); rebuildDesktop(); return; }
  if (d.srcZone && d.srcZone !== zoneId) {
    const src = SORT_ZONES[d.srcZone];
    if (src && !src.readonly && src.get()) src.set(src.get().filter(p => p !== d.path));
  }
  def.set(desired);
  rebuildDesktop();
  toast('桌面布局已保存');
}
function cancelPress() {
  if (!press) return;
  clearTimeout(press.t);
  press.el?.classList.remove('tv-pressing');
  press = null;
}

// 右键 = 菜单键：图标出自身菜单，空白出桌面菜单；全局屏蔽 Chromium 原生菜单
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const el = e.target.closest?.('[data-tv-menu]');
  if (el && el.__tvMenu) { e.stopPropagation(); el.__tvMenu(e); return; } // 右键不产生 click，无需抑制
  if (isBlankTarget(e.target)) showBlankMenu(e.clientX, e.clientY);
});
// 指针按压 = OK 键按住：800ms 触发；松开保留菜单，按住移动则菜单消失进入拖拽
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const el = e.target.closest?.('[data-tv-menu]');
  const blank = !el && isBlankTarget(e.target);
  if (!el && !blank) return;
  cancelPress();
  press = { el, blank, x: e.clientX, y: e.clientY, fired: false, instant: !!(organizing && el), t: 0, src: e.target };
  if (press.instant) return; // 整理态：按下即可拖，无需再等 800ms
  if (el) el.classList.add('tv-pressing');
  press.t = setTimeout(() => {
    if (!press || press.fired) return;
    press.fired = true;
    press.el?.classList.remove('tv-pressing');
    if (press.blank) { enterOrganize(true); return; } // 空白处 → 编辑页面工具条
    enterOrganize(true);
    fireMenu(press.el, {
      clientX: press.x, clientY: press.y, target: press.src,
      preventDefault() {}, stopPropagation() {}, synthetic: true,
    });
  }, LONG_MS);
}, true);
document.addEventListener('pointermove', (e) => {
  if (dragSess) { moveDrag(e); return; }
  if (!press) return;
  const dist = Math.hypot(e.clientX - press.x, e.clientY - press.y);
  if (!press.fired && !press.instant) { if (dist > PRESS_TOL) cancelPress(); return; }
  if (press.blank) return;
  if (dist > (press.instant ? DRAG_TOL : 12) && !dragSess) {
    closeMenu();               // 官方：不松开就移动 → 选择菜单消失，开始拖拽
    startDrag(press.el, e);
  }
});
for (const type of ['pointerup', 'pointercancel']) {
  document.addEventListener(type, () => {
    const p = press;
    if (dragSess) finishDrag();
    cancelPress();
    if (p && p.fired && p.el) guardClick(p.el); // 长按松手后的 click 不应启动应用（按住多久都不会提前过期）
  });
}
addEventListener('blur', () => { if (dragSess) finishDrag(); cancelPress(); }); // 指针移出窗口兜底
// 整理态下短按图标 = 选中（弹菜单，不启动应用）；点空白 = 完成整理
document.addEventListener('click', (e) => {
  if (clickGuard) {
    if (performance.now() < clickGuard.until && (e.target === clickGuard.el || clickGuard.el?.contains(e.target))) {
      e.preventDefault(); e.stopPropagation(); clickGuard = null; return;
    }
    clickGuard = null;
  }
  if (!organizing) return;
  if (e.target.closest?.(PANEL_SEL)) return;
  const el = e.target.closest?.('[data-tv-menu]');
  if (el && el.__tvMenu) { e.preventDefault(); e.stopPropagation(); fireMenu(el, menuEvent(el)); return; }
  if (isBlankTarget(e.target)) exitOrganize();
}, true);
document.addEventListener('dragstart', (e) => { if (organizing || dragSess) e.preventDefault(); }); // 禁用原生 HTML5 拖放

// 重命名小面板（TV 列表菜单里的「重命名」入口）
function showPrompt(x, y, value, cb) {
  closeMenu();
  const p = $('#mini-prompt');
  const input = $('#mini-input');
  input.value = value || '';
  p.hidden = false;
  const r = p.getBoundingClientRect();
  p.style.left = Math.min(Math.max(8, x), innerWidth - r.width - 8) + 'px';
  p.style.top = Math.min(Math.max(8, y - r.height - 8), innerHeight - r.height - 8) + 'px';
  input.focus(); input.select();
  const done = (ok) => { p.hidden = true; $('#mini-ok').onclick = null; input.onkeydown = null; if (ok) cb(input.value.trim()); };
  $('#mini-ok').onclick = () => done(true);
  input.onkeydown = (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
}
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#ctx-menu')) closeMenu();
  if (!e.target.closest('#mini-prompt')) $('#mini-prompt').hidden = true;
});
// 编辑页面工具条：卡片 / 壁纸 / 完成
$('#ob-cards').addEventListener('click', () => openDrawer(currentExt() ? 'page' : 'folder'));
$('#ob-wall').addEventListener('click', () => window.desktop.pickWallpaper());
$('#ob-done').addEventListener('click', () => exitOrganize());

// ---------- 壁纸与时钟 ----------
loadWallpaper($('#wallpaper'));
startClock(({ hh, mm, date, week, lunar }) => {
  $('#clock').textContent = `${hh}:${mm}`;
  $('#dl-date').textContent = `${date}${week}`;
  $('#dl-lunar').textContent = lunar;
});

// ---------- 天气（日期线内） ----------
async function refreshWeather() {
  try {
    const w = await fetchWeather();
    const wi = $('#dl-wicon'), wt = $('#dl-wtemp');
    if (wi) wi.textContent = w.icon;
    if (wt) wt.textContent = `${w.temp}°`;
  } catch (e) {
    console.warn('weather failed:', e);
  }
}
refreshWeather();
setInterval(refreshWeather, 30 * 60 * 1000);

// ---------- 应用图标 ----------
let icons = {};
window.desktop.onIconsReady((map) => {
  icons = map;
  buildDock(); buildDrawer(); buildFolders(); buildHome();
  if (currentExt()) renderExt();
});
function hueOf(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.codePointAt(0)) % 360;
  return h;
}
function fillIcon(el, app) {
  const src = icons[app.path];
  if (src) {
    el.classList.add('has-ico');
    el.textContent = '';
    const img = document.createElement('img');
    img.src = src; img.alt = '';
    el.appendChild(img);
  } else {
    const h = hueOf(app.name);
    el.style.background = `linear-gradient(140deg, hsl(${h} 62% 52%), hsl(${(h + 40) % 360} 58% 38%))`;
    el.textContent = (app.name.trim()[0] || '?').toUpperCase();
  }
}
function makeTile(app) {
  const t = document.createElement('div');
  t.className = 'tile';
  fillIcon(t, app);
  return t;
}

// ---------- 数据 ----------
let appsData = { dock: [], rest: [] };
let usageList = [];          // 曾经用过的应用（持久历史，按最近排序）
let dockApps = null;         // null = 自动优先列表
let folderList = null;       // null = 自动（历史+Dock+全部）
let videoOrder = null;       // null = 自动匹配影视应用；数组 = 整理模式保存的顺序
let dockEdit = false;
function materializeVideoOrder() {
  if (!videoOrder) videoOrder = folderApps('video').map(a => a.path);
}
const allApps = () => [...appsData.dock, ...appsData.rest];
const appByPath = (p) => allApps().find(a => a.path === p) || { name: p.split('\\').pop().replace(/\.lnk$/i, ''), path: p };
function findApp(names) {
  for (const n of names) {
    const hits = allApps()
      .filter(a => a.name.toLowerCase().includes(n.toLowerCase()))
      .sort((a, b) => a.name.length - b.name.length);
    if (hits[0]) return hits[0];
  }
  return null;
}
function launchApp(app) {
  if (!app) return openDrawer(false);
  launch(app.path, app.name);
  window.desktop.recordUsage({ path: app.path, name: app.name });
  notify(`已启动「${app.name}」`, 'launch');
}
window.desktop.onUsageChanged(async () => {
  usageList = await window.desktop.getUsage();
  buildDock(); buildHome();
});

// ---------- 实机首页三件 ----------
function recentApp() {
  return usageList[0] ? appByPath(usageList[0].path) : null;
}
function recentApps(n) {
  return usageList.slice(0, n).map(u => appByPath(u.path)).filter(a => a && a.path);
}
function folderCurrent() {
  if (folderList) return folderList.map(appByPath);
  const seen = new Set(); const list = [];
  for (const p of [...usageList.map(x => x.path), ...appsData.dock.map(a => a.path), ...allApps().map(a => a.path)]) {
    if (seen.has(p)) continue;
    seen.add(p);
    list.push(appByPath(p));
    if (list.length >= 9) break;
  }
  return list;
}
function materializeFolder() {
  if (!folderList) folderList = folderCurrent().map(a => a.path);
}
function miniIconButton(app, label, onMenu) {
  const b = document.createElement('button');
  b.className = 'mini-btn';
  b.dataset.path = app.path;
  b.title = (label || app.name) + '（长按 / 右键打开菜单）';
  b.setAttribute('aria-label', b.title);
  b.appendChild(makeTile(app));
  b.addEventListener('click', (e) => { e.stopPropagation(); launchApp(app); });
  b.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.stopPropagation(); b.click(); } });
  const menu = onMenu || ((e) => showMenu(e.clientX, e.clientY, [
    { label: '打开', ico: 'play', fn: () => launchApp(app) },
    { label: '添加到常用文件夹', ico: 'add', fn: () => addFolderApp(app) },
  ]));
  bindLongPress(b, (e) => { e.stopPropagation(); menu(e); });
  return b;
}
function buildHome() {
  // ---- 影视宽卡：真实匹配 + 计数 + 空态引导（整理后可保存自定义顺序） ----
  const videoApps = videoOrder ? videoOrder.map(appByPath).filter(a => a?.path) : folderApps('video');
  $('#home-wide-sub').textContent = videoApps.length ? `${videoApps.length} 个影视应用` : '未检测到影视应用';
  const wi = $('#wide-icons');
  wi.innerHTML = '';
  if (videoApps.length) {
    for (const app of videoApps) wi.appendChild(miniIconButton(app));
  } else {
    const tip = document.createElement('div');
    tip.className = 'wide-empty';
    const a = document.createElement('button');
    a.className = 'wide-empty-ico mini-btn';
    a.title = '添加影视应用';
    a.setAttribute('aria-label', '添加影视应用');
    a.innerHTML = icon('add');
    a.addEventListener('click', (e) => { e.stopPropagation(); openDrawer('folder'); });
    tip.appendChild(a);
    const s = document.createElement('span');
    s.textContent = '添加影视应用';
    tip.appendChild(s);
    wi.appendChild(tip);
  }

  // ---- 最近使用方卡：历史列表（3）+ 播放键 + 空态 ----
  const recents = recentApps(3);
  const hsText = $('#hs-text');
  if (recents.length) {
    hsText.textContent = recents[0].name;
    hsText.title = `最近使用：${recents.map(a => a.name).join('、')}`;
  } else {
    hsText.textContent = '开始使用';
    hsText.title = '点击浏览全部应用';
  }
  const hi = $('#hs-ico');
  hi.innerHTML = '';
  if (recents.length) hi.appendChild(miniIconButton(recents[0], `打开 ${recents[0].name}`));
  else { const d = document.createElement('div'); d.className = 'tile'; d.innerHTML = icon('appstore'); hi.appendChild(d); }
  const hl = $('#hs-list');
  hl.innerHTML = '';
  for (const app of recents.slice(1, 3)) hl.appendChild(miniIconButton(app, app.name, (e) => {
    showMenu(e.clientX, e.clientY, [
      { label: '打开', ico: 'play', fn: () => launchApp(app) },
      { label: '不再显示', ico: 'delete', danger: true, fn: () => {
        window.desktop.removeUsage(app.path);
        usageList = usageList.filter(u => u.path !== app.path);
        buildHome(); buildDock();
        toast(`已从最近使用移除「${app.name}」`);
      } },
    ]);
  }));

  const f = $('#home-folder');
  f.innerHTML = '';
  const list = folderCurrent();
  for (const app of list) {
    const b = document.createElement('button');
    b.className = 'mini-btn';
    b.dataset.path = app.path;
    b.title = app.name + '（长按 / 右键打开菜单）';
    b.appendChild(makeTile(app));
    b.addEventListener('click', (e) => { e.stopPropagation(); launchApp(app); });
    bindLongPress(b, (e) => {
      e.stopPropagation();
      showMenu(e.clientX, e.clientY, [
        { label: '打开', ico: 'play', fn: () => launchApp(app) },
        { label: '从文件夹移除', ico: 'delete', danger: true, fn: () => {
          materializeFolder();
          folderList = folderList.filter(p => p !== app.path);
          window.desktop.setSetting('folderApps', folderList);
          buildHome();
          toast(`已从文件夹移除「${app.name}」`);
        } },
      ]);
    });
    f.appendChild(b);
  }
  if (list.length < 9) {
    const add = document.createElement('button');
    add.className = 'mini-btn folder-add';
    add.title = '添加应用到文件夹';
    add.innerHTML = icon('add');
    add.addEventListener('click', (e) => { e.stopPropagation(); openDrawer('folder'); });
    f.appendChild(add);
  }
}
$('#home-wide').addEventListener('click', (e) => {
  if (e.target.closest('.mini-btn')) return; // 图标已自行处理
  openFolder('video');
});
$('#home-wide').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); openFolder('video'); }
});
$('#home-recent').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('#home-recent').click(); }
});
$('#home-recent').addEventListener('click', (e) => {
  if (e.target.closest('.mini-btn, .hs-play')) return;
  const r = recentApp();
  if (r) launchApp(r); else openDrawer(false);
});
$('#hs-play').addEventListener('click', (e) => {
  e.stopPropagation();
  const r = recentApp();
  if (r) launchApp(r); else openDrawer(false);
});
window.desktop.getDeviceInfo().then(info => {
  if (info?.username) {
    $('#avatar').textContent = info.username.trim()[0].toUpperCase();
    $('#avatar').title = `Windows 账户：${info.username}`;
  }
});

// ---------- 右上角功能对接 ----------
async function refreshNetwork() {
  const n = await window.desktop.getNetworkInfo();
  const b = $('#btn-network');
  b.classList.toggle('off', n.connected === false && !n.unknown);
  b.title = n.connected
    ? `已连接：${n.ssid}${n.signal != null ? `（信号 ${n.signal}%）` : ''} · 点击打开网络设置`
    : (n.unknown ? '网络状态未知（需位置权限）· 点击打开网络设置' : 'WLAN 未连接 · 点击打开网络设置');
}
refreshNetwork();
setInterval(refreshNetwork, 30000);
$('#btn-network').addEventListener('click', () => launch('ms-settings:network-wifi', '网络'));
$('#avatar').addEventListener('click', () => launch('ms-settings:yourinfo', '账户'));
$('#set-win-settings').addEventListener('click', () => launch('ms-settings:', 'Windows 设置'));

// ---------- Dock（常用区可自定义 + 右区=使用历史） ----------
const DOCK_MAX = 5; // Vision 单组 ≤6（含全部应用键）
function dockFreqApps() {
  if (dockApps) return dockApps.map(appByPath).slice(0, DOCK_MAX);
  return appsData.dock.slice(0, DOCK_MAX);
}
function materializeDock() {
  if (!dockApps) dockApps = dockFreqApps().map(a => a.path);
}
function saveDock() { window.desktop.setSetting('dockApps', dockApps); }
function dockButton(app, editable, zone) { // zone: 'freq' | 'usage'
  const b = document.createElement('button');
  b.className = 'dock-item';
  b.dataset.name = app.name;
  b.dataset.path = app.path;
  b.title = app.name;
  fillIcon(b, app);
  if (editable) {
    b.draggable = true;
    b.classList.add('editable');
    const x = document.createElement('span');
    x.className = 'dock-x';
    x.innerHTML = icon('close');
    x.title = '移除';
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      materializeDock();
      dockApps = dockApps.filter(p => p !== app.path);
      saveDock(); buildDock();
      toast(`已从 Dock 移除「${app.name}」`);
    });
    b.appendChild(x);
    b.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', app.path); b.classList.add('dragging'); });
    b.addEventListener('dragend', () => b.classList.remove('dragging'));
    b.addEventListener('dragover', (e) => { e.preventDefault(); b.classList.add('drag-over'); });
    b.addEventListener('dragleave', () => b.classList.remove('drag-over'));
    b.addEventListener('drop', (e) => {
      e.preventDefault(); b.classList.remove('drag-over');
      const from = e.dataTransfer.getData('text/plain');
      if (!from || from === app.path) return;
      materializeDock();
      const fi = dockApps.indexOf(from), ti = dockApps.indexOf(app.path);
      if (fi < 0 || ti < 0) return;
      dockApps.splice(fi, 1);
      dockApps.splice(ti, 0, from);
      saveDock(); buildDock();
    });
    b.addEventListener('click', (e) => { e.stopPropagation(); }); // 编辑态不启动
    bindLongPress(b, (e) => { e.stopPropagation(); showDockMenu(e, app, zone); });
  } else {
    b.addEventListener('click', () => launchApp(app));
    bindLongPress(b, (e) => { e.stopPropagation(); showDockMenu(e, app, zone); });
  }
  return b;
}
function showDockMenu(e, app, zone) {
  const items = [{ label: '打开', ico: 'play', fn: () => launchApp(app) }];
  if (zone === 'freq') {
    items.push(
      { label: '左移', ico: 'arrow_left', fn: () => { materializeDock(); const i = dockApps.indexOf(app.path); if (i > 0) { dockApps.splice(i, 1); dockApps.splice(i - 1, 0, app.path); saveDock(); buildDock(); } } },
      { label: '右移', ico: 'arrow_right', fn: () => { materializeDock(); const i = dockApps.indexOf(app.path); if (i >= 0 && i < dockApps.length - 1) { dockApps.splice(i, 1); dockApps.splice(i + 1, 0, app.path); saveDock(); buildDock(); } } },
      { sep: true },
      { label: '从 Dock 移除', ico: 'delete', danger: true, fn: () => {
        materializeDock();
        dockApps = dockApps.filter(p => p !== app.path);
        saveDock(); buildDock();
        toast(`已从 Dock 移除「${app.name}」`);
      } },
    );
  } else if (zone === 'usage') {
    items.push({ sep: true }, { label: '不再显示', ico: 'delete', danger: true, fn: () => {
      window.desktop.removeUsage(app.path);
      usageList = usageList.filter(u => u.path !== app.path);
      buildDock(); buildHome();
      toast(`已从历史移除「${app.name}」`);
    } });
  } else {
    items.push({ label: '浏览全部应用', ico: 'appstore', fn: () => openDrawer(false) });
  }
  showMenu(e.clientX, e.clientY, items);
}
function buildDock() {
  const freq = $('#dock-freq');
  freq.innerHTML = '';
  for (const app of dockFreqApps()) freq.appendChild(dockButton(app, dockEdit, 'freq'));
  if (dockEdit) {
    const add = document.createElement('button');
    add.className = 'dock-item dock-add';
    add.title = '添加应用（最多 5 个）';
    add.innerHTML = icon('add');
    add.addEventListener('click', () => openDrawer('dock'));
    freq.appendChild(add);
    const done = document.createElement('button');
    done.className = 'dock-item dock-done';
    done.title = '完成编辑';
    done.innerHTML = icon('allread');
    done.addEventListener('click', exitDockEdit);
    freq.appendChild(done);
  } else {
    const all = document.createElement('button');
    all.className = 'dock-item';
    all.dataset.name = '全部应用';
    all.innerHTML = icon('appstore');
    all.addEventListener('click', () => openDrawer(false));
    freq.appendChild(all);
  }
  const rec = $('#dock-recent');
  rec.innerHTML = '';
  $('#dock-sep').hidden = usageList.length === 0 || dockEdit;
  for (const u of usageList.slice(0, 3)) rec.appendChild(dockButton(appByPath(u.path), false, 'usage'));
}
function enterDockEdit() {
  dockEdit = true;
  buildDock();
  toast('Dock 编辑：拖拽排序 · × 移除 · + 添加 · ✓ 完成');
}
function exitDockEdit() {
  dockEdit = false;
  buildDock();
  toast('Dock 已保存');
}
function addDockApp(app) {
  materializeDock();
  if (dockApps.includes(app.path)) return toast('已在 Dock 中');
  if (dockApps.length >= DOCK_MAX) return toast(`常用区最多 ${DOCK_MAX} 个（官方单组≤6）`);
  dockApps.push(app.path);
  saveDock(); buildDock();
  toast(`已添加「${app.name}」到 Dock`);
}

// ---------- 抽屉（搜索 + 三目标添加模式） ----------
let drawerQuery = '';
let pickTarget = null; // null | 'page' | 'dock' | 'folder'
const PICK_TITLES = { page: '添加到拓展页', dock: '添加到 Dock 常用区', folder: '添加到常用文件夹' };
function buildDrawer() {
  const grid = $('#drawer-grid');
  grid.innerHTML = '';
  const q = drawerQuery.trim().toLowerCase();
  const list = allApps().filter(a => !q || a.name.toLowerCase().includes(q));
  for (const app of list) {
    const b = document.createElement('button');
    b.className = 'drawer-app';
    b.appendChild(makeTile(app));
    const s = document.createElement('span');
    s.textContent = app.name;
    b.appendChild(s);
    b.addEventListener('click', () => {
      if (pickTarget === 'page') addAppToPage(app);
      else if (pickTarget === 'dock') addDockApp(app);
      else if (pickTarget === 'folder') addFolderApp(app);
      else { launchApp(app); closeDrawer(); }
    });
    grid.appendChild(b);
  }
  if (!list.length) {
    const d = document.createElement('div');
    d.style.cssText = 'grid-column:1/-1;text-align:center;padding:30px 0;color:rgba(28,29,36,.5);font-size:13px;';
    d.textContent = `没有匹配「${drawerQuery}」的应用`;
    grid.appendChild(d);
  }
}
$('#drawer-search').addEventListener('input', (e) => { drawerQuery = e.target.value; buildDrawer(); });
function openDrawer(target) {
  pickTarget = target || null;
  $('#drawer-title').textContent = pickTarget ? PICK_TITLES[pickTarget] : '全部应用';
  $('#drawer').hidden = false;
  $('#drawer-search').focus();
}
function closeDrawer() { $('#drawer').hidden = true; pickTarget = null; }
$('#drawer-close').addEventListener('click', closeDrawer);
$('#drawer').addEventListener('click', (e) => { if (e.target.id === 'drawer') closeDrawer(); });

// ---------- 文件夹自定义 ----------
function addFolderApp(app) {
  materializeFolder();
  if (folderList.includes(app.path)) return toast('已在文件夹中');
  if (folderList.length >= 9) return toast('文件夹已满（9 格），长按 / 右键图标可移除');
  folderList.push(app.path);
  window.desktop.setSetting('folderApps', folderList);
  buildHome();
  toast(`已添加「${app.name}」到文件夹`);
}

// ---------- 图标矩阵卡 ----------
const FOLDERS = {
  video: { title: '影视', max: 4, backfill: false, match: ['PotPlayer', 'VLC', '爱奇艺', '腾讯视频', '芒果', '哔哩哔哩', 'bilibili', '优酷', 'KMPlayer'] },
  music: { title: '音乐', max: 4, backfill: false, match: ['网易云', 'QQ音乐', '酷狗', 'Spotify', 'Music', '喜马拉雅'] },
  office: { title: '办公', max: 4, match: ['Word', 'Excel', 'PowerPoint', 'OneNote', 'Outlook', 'WPS'] },
  games: { title: '游戏', max: 4, match: ['Steam', 'Epic', 'Xbox', 'WeGame', 'Battle.net', '米哈游', '原神'] },
};
function folderApps(key) {
  const def = FOLDERS[key];
  const seen = new Set(); const out = [];
  for (const m of def.match) {
    const hit = findApp([m]);
    if (hit && !seen.has(hit.path)) { seen.add(hit.path); out.push(hit); }
    if (out.length >= def.max) break;
  }
  if (def.backfill) {
    for (const a of allApps()) {
      if (out.length >= def.max) break;
      if (!seen.has(a.path)) { seen.add(a.path); out.push(a); }
    }
  }
  return out;
}
function buildFolders() {
  for (const key of Object.keys(FOLDERS)) {
    const minis = $('#minis-' + key);
    if (!minis) continue;
    minis.innerHTML = '';
    for (const app of folderApps(key)) {
      const b = document.createElement('button');
      b.className = 'mini-btn';
      b.title = app.name;
      b.appendChild(makeTile(app));
      b.addEventListener('click', (e) => { e.stopPropagation(); launchApp(app); });
      minis.appendChild(b);
    }
  }
  const all = $('#minis-all');
  if (all) {
    all.innerHTML = '';
    for (const app of allApps().slice(0, 8)) {
      const b = document.createElement('button');
      b.className = 'mini-btn';
      b.title = app.name;
      b.appendChild(makeTile(app));
      b.addEventListener('click', (e) => { e.stopPropagation(); launchApp(app); });
      all.appendChild(b);
    }
  }
}
function openFolder(key) {
  const apps = folderApps(key);
  if (!apps.length) return openDrawer(false);
  $('#folder-title').textContent = FOLDERS[key].title;
  const grid = $('#folder-grid');
  grid.innerHTML = '';
  for (const app of apps) {
    const b = document.createElement('button');
    b.className = 'folder-app';
    b.appendChild(makeTile(app));
    const s = document.createElement('span');
    s.textContent = app.name;
    b.appendChild(s);
    b.addEventListener('click', () => { launchApp(app); closeFolder(); });
    grid.appendChild(b);
  }
  $('#folder-pop').hidden = false;
  grid.querySelector('button')?.focus();
}
function closeFolder() { $('#folder-pop').hidden = true; }
$('#folder-pop').addEventListener('click', (e) => { if (e.target.id === 'folder-pop') closeFolder(); });

// ---------- 页模型：首页 + 拓展页 ----------
const BUILTIN = [{ id: 'home', name: '首页' }];
let extPages = [];
let pageIdx = 0;
const pages = () => [...BUILTIN, ...extPages];
const currentExt = () => pageIdx >= BUILTIN.length ? extPages[pageIdx - BUILTIN.length] : null;

function savePages() { window.desktop.setPages(extPages); }
function renderDots() {
  const bar = $('#scene-bar');
  bar.innerHTML = '';
  const pill = document.createElement('div');
  pill.id = 'scene-pill';
  bar.appendChild(pill);
  pages().forEach((p, i) => {
    const d = document.createElement('button');
    d.className = 'scene-dot' + (i === pageIdx ? ' active' : '');
    d.title = p.name + (i >= BUILTIN.length ? '（长按 / 右键管理）' : '');
    d.addEventListener('click', () => switchPage(i));
    if (i >= BUILTIN.length) {
      bindLongPress(d, (e) => {
        const p = pages()[i];
        showMenu(e.clientX, e.clientY, [
          { label: '重命名', ico: 'more', fn: () => showPrompt(e.clientX, e.clientY - 60, p.name, (v) => { if (v) { p.name = v; savePages(); renderDots(); toast('已重命名'); } }) },
          { label: '删除拓展页', ico: 'delete', danger: true, fn: () => {
            showConfirm(e.clientX, e.clientY, {
              title: '删除拓展页', desc: `「${p.name}」中的应用快捷方式将被移除。`, ok: '删除', danger: true,
              fn: () => {
                extPages.splice(i - BUILTIN.length, 1);
                savePages();
                switchPage(Math.min(pageIdx, pages().length - 1));
                notify(`已删除拓展页「${p.name}」`, 'page');
              },
            });
          } },
        ]);
      });
    }
    pill.appendChild(d);
  });
  const add = document.createElement('button');
  add.id = 'scene-add';
  add.title = '新建拓展页';
  add.innerHTML = icon('add');
  add.addEventListener('click', addExtPage);
  bar.appendChild(add);
}
function addExtPage() {
  extPages.push({ id: 'p' + Date.now(), name: '拓展 ' + (extPages.length + 1), apps: [] });
  savePages();
  switchPage(pages().length - 1);
  notify('新建拓展屏', 'page');
}
function renderExt() {
  const p = currentExt();
  const grid = $('#ext-grid');
  grid.innerHTML = '';
  if (!p) return;
  for (const path of p.apps) {
    const app = appByPath(path);
    const cell = document.createElement('div');
    cell.className = 'ext-cell';
    cell.dataset.path = path;
    const b = document.createElement('button');
    b.className = 'ext-app';
    b.title = app.name + '（长按 / 右键打开菜单）';
    b.appendChild(makeTile(app));
    b.addEventListener('click', () => launchApp(app));
    bindLongPress(cell, (e) => {
      showMenu(e.clientX, e.clientY, [
        { label: '打开', ico: 'play', fn: () => launchApp(app) },
        { label: '左移', ico: 'arrow_left', fn: () => { const i2 = p.apps.indexOf(path); if (i2 > 0) { p.apps.splice(i2, 1); p.apps.splice(i2 - 1, 0, path); savePages(); renderExt(); } } },
        { label: '右移', ico: 'arrow_right', fn: () => { const i2 = p.apps.indexOf(path); if (i2 >= 0 && i2 < p.apps.length - 1) { p.apps.splice(i2, 1); p.apps.splice(i2 + 1, 0, path); savePages(); renderExt(); } } },
        { sep: true },
        { label: '从拓展页移除', ico: 'delete', danger: true, fn: () => {
          p.apps = p.apps.filter(x => x !== path);
          savePages(); renderExt();
          toast(`已移除「${app.name}」`);
        } },
      ]);
    });
    cell.appendChild(b);
    const s = document.createElement('span');
    s.textContent = app.name;
    cell.appendChild(s);
    grid.appendChild(cell);
  }
  const addCell = document.createElement('div');
  addCell.className = 'ext-cell';
  const add = document.createElement('button');
  add.className = 'ext-add';
  add.title = '添加常用应用';
  add.innerHTML = icon('add');
  add.addEventListener('click', () => openDrawer('page'));
  addCell.appendChild(add);
  const s = document.createElement('span');
  s.textContent = '添加应用';
  addCell.appendChild(s);
  grid.appendChild(addCell);
}
function addAppToPage(app) {
  const p = currentExt();
  if (!p) return;
  if (!p.apps.includes(app.path)) p.apps.push(app.path);
  savePages(); renderExt();
  toast(`已添加「${app.name}」`);
  notify(`拓展页添加「${app.name}」`, 'page');
}
function switchPage(i) {
  const n = pages().length;
  pageIdx = ((i % n) + n) % n;
  const id = pageIdx < BUILTIN.length ? BUILTIN[pageIdx].id : 'ext';
  $$('.scene').forEach(s => s.classList.toggle('active', s.dataset.scene === id));
  if (id === 'ext') renderExt();
  renderDots();
  window.desktop.setSetting('lastPage', pageIdx);
}

// ---------- 非卡片区域左右滑动切页 ----------
let drag = null;
document.addEventListener('pointerdown', (e) => {
  if (organizing || dragSess) return; // 整理态由拖拽引擎接管，不触发切页
  if (e.target.closest('.card, #dock, button, input, select, .mini-btn, .ext-cell, #drawer, #folder-pop, #settings')) return;
  drag = { x: e.clientX, dx: 0, idx: pageIdx };
});
document.addEventListener('pointermove', (e) => { if (drag) drag.dx = e.clientX - drag.x; });
document.addEventListener('pointerup', () => {
  if (performance.now() - lastDragTs < 350) { drag = null; return; }
  if (drag && Math.abs(drag.dx) > 60) switchPage(drag.idx + (drag.dx < 0 ? 1 : -1));
  drag = null;
});
let wheelLock = 0;
document.addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaX) > 40 && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    const now = Date.now();
    if (now - wheelLock > 600) { wheelLock = now; switchPage(pageIdx + (e.deltaX > 0 ? 1 : -1)); }
  }
}, { passive: true });

// ---------- 卡片动作 ----------
const CARD_ACTIONS = {
  apps: () => openDrawer(false),
  'folder-video': () => openFolder('video'),
  'folder-music': () => openFolder('music'),
  'folder-office': () => openFolder('office'),
  'folder-games': () => openFolder('games'),
};
let removedCards = [];
const HOME_NAMES = { wide: '影视宽卡', recent: '最近使用卡', folder: '常用文件夹' };
function applyRemovedCards() {
  $$('.card, [data-home]').forEach(c => {
    const key = c.dataset.action || c.dataset.home;
    c.style.display = removedCards.includes(key) ? 'none' : '';
  });
}
$$('.card, [data-home]').forEach(card => {
  bindLongPress(card, (e) => {
    if (e.target.closest('.mini-btn')) return; // 图标有自己的菜单
    const key = card.dataset.action || card.dataset.home;
    if (!key) return;
    const name = card.querySelector('.card-title')?.textContent || HOME_NAMES[card.dataset.home] || key;
    const del = () => {
      removedCards.push(key);
      window.desktop.setSetting('removedCards', removedCards);
      applyRemovedCards();
      toast(`已删除「${name}」，设置中可恢复`);
      notify(`已删除卡片「${name}」`, 'card');
    };
    const items = [{ label: '删除卡片', ico: 'delete', danger: true, fn: del }];
    if (removedCards.length) items.push({ label: '恢复已删卡片', ico: 'refresh', fn: restoreAllCards });
    if (card.dataset.home === 'folder') items.push({ sep: true }, { label: '管理文件夹应用', ico: 'add', fn: () => openDrawer('folder') });
    if (card.dataset.home === 'wide') items.push({ sep: true }, { label: '添加影视应用', ico: 'add', fn: () => openDrawer('folder') });
    showMenu(e.clientX, e.clientY, items);
  });
  if (card.classList.contains('card')) {
    card.addEventListener('click', () => CARD_ACTIONS[card.dataset.action]?.());
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); CARD_ACTIONS[card.dataset.action]?.(); }
    });
    card.addEventListener('mousemove', (e) => {
      const r = card.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width;
      const py = (e.clientY - r.top) / r.height;
      card.style.setProperty('--mx', (px * 100).toFixed(1) + '%');
      card.style.setProperty('--my', (py * 100).toFixed(1) + '%');
      card.style.setProperty('--ry', ((px - .5) * 5).toFixed(2) + 'deg');
      card.style.setProperty('--rx', ((.5 - py) * 5).toFixed(2) + 'deg');
    });
    card.addEventListener('mouseleave', () => {
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
    });
  }
});

// ---------- 追光光标 ----------
(() => {
  const glow = $('#cursor-glow');
  let tx = innerWidth / 2, ty = innerHeight / 2, x = tx, y = ty;
  addEventListener('mousemove', (e) => { tx = e.clientX; ty = e.clientY; });
  const loop = () => {
    x += (tx - x) * 0.22;
    y += (ty - y) * 0.22;
    glow.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    requestAnimationFrame(loop);
  };
  loop();
})();

// ---------- 设置 ----------
function openSettings() { $('#settings').hidden = false; $('#settings-close').focus(); }
function closeSettings() { $('#settings').hidden = true; }
$('#settings-close').addEventListener('click', closeSettings);
$('#settings').addEventListener('click', (e) => { if (e.target.id === 'settings') closeSettings(); });
function applyGlass(on) { document.body.classList.toggle('glass-blur', !!on); }
function applySettings(s) {
  applyGlass(s.glass);
  document.body.classList.toggle('no-glow', !s.glow);
}
function populateSettings(s) {
  $('#set-glass').checked = s.glass;
  $('#set-glow').checked = s.glow;
  $('#set-autostart').checked = s.autostart;
  removedCards = s.removedCards || [];
  applyRemovedCards();
  refreshThumb();
}
$('#set-restore-cards').addEventListener('click', restoreAllCards);
$('#set-dock-edit').addEventListener('click', () => {
  closeSettings();
  dockEdit ? exitDockEdit() : enterDockEdit();
});
$('#set-folder-manage').addEventListener('click', () => { closeSettings(); openDrawer('folder'); });
async function refreshThumb() {
  const d = await window.desktop.getWallpaperData();
  const thumb = $('#set-thumb');
  if (!d) {
    thumb.src = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 86 48"><rect width="86" height="48" fill="#241b36"/><circle cx="64" cy="14" r="7" fill="#f7e8cd"/><polygon points="0,40 20,26 40,38 60,24 86,36 86,48 0,48" fill="#372c52"/></svg>');
  } else if (d.isVideo) {
    thumb.src = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 86 48"><rect width="86" height="48" fill="#1a1b22"/><text x="43" y="30" font-size="18" text-anchor="middle" fill="#fff">🎬</text></svg>');
  } else {
    thumb.src = `data:${d.mime};base64,${d.data}`;
  }
}
$('#set-glass').addEventListener('change', (e) => window.desktop.setSetting('glass', e.target.checked));
$('#set-glow').addEventListener('change', (e) => window.desktop.setSetting('glow', e.target.checked));
$('#set-autostart').addEventListener('change', (e) => window.desktop.setSetting('autostart', e.target.checked));
$('#set-pick-wall').addEventListener('click', () => window.desktop.pickWallpaper());
$('#set-default-wall').addEventListener('click', () => window.desktop.clearWallpaper());
$('#set-show-desktop').addEventListener('click', () => { closeSettings(); window.desktop.showOriginalDesktop(); });
$('#set-win-network').addEventListener('click', () => launch('ms-settings:network-wifi', '网络'));
$('#set-win-bt').addEventListener('click', () => launch('ms-settings:bluetooth', '蓝牙'));
$('#set-reset').addEventListener('click', (e) => {
  showConfirm(e.clientX, e.clientY, {
    title: '重置外观与行为',
    desc: '恢复默认开关与卡片显示，保留壁纸、拓展屏与整理后的布局。',
    ok: '重置', danger: true,
    fn: () => {
      window.desktop.setSetting('glass', false);
      window.desktop.setSetting('glow', true);
      window.desktop.setSetting('removedCards', []);
      removedCards = [];
      applyRemovedCards();
      toast('已重置外观与行为');
      notify('已重置外观与行为设置', 'info');
    },
  });
});
window.desktop.onSettingsChanged((s) => { applySettings(s); populateSettings(s); });
window.desktop.onWallpaperChanged(() => { refreshThumb(); notify('壁纸已更换', 'wall'); });
$('#btn-search').addEventListener('click', () => openDrawer(false));

// ---------- 控制中心 ----------
let quickTimer = 0;
async function refreshQuick() {
  const s = await window.desktop.getQuickState();
  $('#cc-wifi-sub').textContent = s.net.connected ? (s.net.ssid || '已连接') : (s.net.unknown ? '未知' : '未连接');
  $('#cc-wifi').classList.toggle('off', !s.net.connected);
  $('#cc-bt-sub').textContent = s.bt ? '已开启' : '关闭';
  $('#cc-bt').classList.toggle('off', !s.bt);
  if (s.volume != null) { $('#cc-volume').value = s.volume; $('#cc-vol-val').textContent = s.volume; }
  const briRow = $('#cc-brightness').closest('.cc-slider');
  if (s.brightness == null) briRow.style.display = 'none';
  else { briRow.style.display = ''; $('#cc-brightness').value = s.brightness; }
}
function openControl() {
  $('#notif-pop').hidden = true;
  $('#control-pop').hidden = false;
  refreshQuick();
  clearInterval(quickTimer);
  quickTimer = setInterval(refreshQuick, 5000);
}
function closeControl() { $('#control-pop').hidden = true; clearInterval(quickTimer); }
$('#btn-control').addEventListener('click', () => { $('#control-pop').hidden ? openControl() : closeControl(); });
$('#control-close').addEventListener('click', closeControl);
$('#cc-wifi').addEventListener('click', () => launch('ms-settings:network-wifi', '网络'));
$('#cc-bt').addEventListener('click', () => launch('ms-settings:bluetooth', '蓝牙'));
$('#cc-eye').addEventListener('click', () => launch('ms-settings:nightlight', '夜间光'));
$('#cc-dark').addEventListener('click', () => launch('ms-settings:colors', '主题'));
let volT = 0, briT = 0;
$('#cc-volume').addEventListener('input', (e) => {
  $('#cc-vol-val').textContent = e.target.value;
  clearTimeout(volT);
  volT = setTimeout(() => window.desktop.setVolume(+e.target.value), 150);
});
$('#cc-brightness').addEventListener('input', (e) => {
  clearTimeout(briT);
  briT = setTimeout(() => window.desktop.setBrightness(+e.target.value), 150);
});
$('#cc-app-settings').addEventListener('click', () => { closeControl(); openSettings(); });
$('#cc-win-settings').addEventListener('click', () => launch('ms-settings:', 'Windows 设置'));

// ---------- 通知中心 ----------
function notify(text, type) { window.desktop.pushNotification({ text, type: type || 'info' }); }
async function renderNotifs() {
  const { list, readTs } = await window.desktop.getNotifications();
  const box = $('#notif-list');
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = '<div class="notif-empty">暂无通知</div>';
  }
  const ICO = { launch: 'play', network: 'wlan_f', wall: 'folder', card: 'delete', page: 'add', info: 'more' };
  for (const n of list) {
    const d = document.createElement('div');
    d.className = 'notif-item' + (n.ts > readTs ? ' unread' : '');
    const ico = document.createElement('span');
    ico.className = 'notif-ico';
    ico.innerHTML = icon(ICO[n.type] || 'more');
    const body = document.createElement('div');
    body.className = 'notif-body';
    const t = document.createElement('div');
    t.className = 'notif-text';
    t.textContent = n.text;
    const ts = document.createElement('div');
    ts.className = 'notif-ts';
    ts.textContent = new Date(n.ts).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    body.appendChild(t); body.appendChild(ts);
    d.appendChild(ico); d.appendChild(body);
    box.appendChild(d);
  }
  const unread = list.filter(n => n.ts > readTs).length;
  const badge = $('#notif-badge');
  if (badge) { badge.hidden = unread === 0; badge.textContent = unread > 9 ? '9+' : unread; }
}
function openNotifs() {
  closeControl();
  $('#notif-pop').hidden = false;
  renderNotifs();
  window.desktop.markNotificationsRead();
}
function closeNotifs() { $('#notif-pop').hidden = true; }
$('#btn-notif').addEventListener('click', () => { $('#notif-pop').hidden ? openNotifs() : closeNotifs(); });
$('#notif-close').addEventListener('click', closeNotifs);
$('#notif-clear').addEventListener('click', () => window.desktop.clearNotifications());
window.desktop.onNotificationsChanged(() => renderNotifs());
window.desktop.onOpenSettings(() => openSettings());
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#control-pop, #btn-control')) closeControl();
  if (!e.target.closest('#notif-pop, #btn-notif')) closeNotifs();
});

// ---------- 键盘导航 / 遥控器按键语义 ----------
// capture 阶段接管键盘：抢在元素自身 keydown 之前，避免 Enter 被提前当短按执行
document.addEventListener('keydown', (e) => {
  if (menuEl) { if (!handleMenuKey(e)) e.preventDefault(); return; }
  if (e.key === 'ContextMenu') {                // 菜单键：焦点元素 / 桌面空白
    e.preventDefault();
    const el = document.activeElement?.closest?.('[data-tv-menu]');
    if (el && el.__tvMenu) fireMenu(el, menuEvent(el));
    else showBlankMenu(innerWidth / 2, innerHeight / 2);
    return;
  }
  const tag = document.activeElement?.tagName;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return; // 输入控件自己处理按键（含重命名 Esc）
  if (e.key === 'Escape') {
    if (organizing) { exitOrganize(); return; } // 返回键：完成整理
    if (dockEdit) { exitDockEdit(); return; }
    closeDrawer(); closeFolder(); closeSettings(); closeControl(); closeNotifs();
    return;
  }
  // 确认键长按 = OK 键长按：800ms 进整理模式并弹编辑菜单；短按则原样激活
  if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && !keyHold) {
    const el = document.activeElement?.closest?.('[data-tv-menu]');
    if (el) {
      e.preventDefault(); e.stopPropagation();
      const h = { el, fired: false, t: 0 };
      h.t = setTimeout(() => {
        h.fired = true; keyHold = null;
        enterOrganize(true);
        fireMenu(el, menuEvent(el));
      }, LONG_MS);
      keyHold = h;
      return;
    }
  }
  if (e.key === 'PageDown') { e.preventDefault(); switchPage(pageIdx + 1); return; }
  if (e.key === 'PageUp') { e.preventDefault(); switchPage(pageIdx - 1); return; }
  if (!$('#drawer').hidden || !$('#folder-pop').hidden || !$('#settings').hidden) return;
  const cards = $$('.scene.active .card');
  const dockItems = $$('#dock .dock-item');
  const active = document.activeElement;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
    e.preventDefault();
    if (cards.includes(active)) {
      const i = cards.indexOf(active);
      if (e.key === 'ArrowRight') cards[(i + 1) % cards.length].focus();
      else if (e.key === 'ArrowLeft') cards[(i - 1 + cards.length) % cards.length].focus();
      else if (e.key === 'ArrowDown') dockItems[0]?.focus();
    } else if (dockItems.includes(active)) {
      const i = dockItems.indexOf(active);
      if (e.key === 'ArrowRight') dockItems[(i + 1) % dockItems.length].focus();
      else if (e.key === 'ArrowLeft') dockItems[(i - 1 + dockItems.length) % dockItems.length].focus();
      else if (e.key === 'ArrowUp') cards[0]?.focus();
    } else {
      cards[0]?.focus();
    }
  }
}, true);

document.addEventListener('keyup', (e) => {
  if (!keyHold || (e.key !== 'Enter' && e.key !== ' ')) return;
  const h = keyHold; keyHold = null;
  clearTimeout(h.t);
  if (!h.fired) activateTv(h.el); // 短按确认键 = 原样打开
});

// ---------- 启动 ----------
(async () => {
  const cfg = await window.desktop.getConfig();
  usageList = await window.desktop.getUsage();
  extPages = cfg.pages || [];
  dockApps = cfg.dockApps || null;
  folderList = cfg.folderApps || null;
  videoOrder = cfg.videoApps || null;
  appsData = await loadApps();
  const st = await window.desktop.getSettings();
  applySettings(st);
  populateSettings(st);
  buildDock(); buildDrawer(); buildFolders(); buildHome();
  renderNotifs();
  switchPage(Math.min(cfg.lastPage || 0, pages().length - 1));
})();