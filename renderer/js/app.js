// UI 组装与交互：首页+拓展页 / 光点指示 / 滑动切页 / Dock与文件夹自定义 / 使用历史
import { startClock, fetchWeather, loadApps, launch, loadWallpaper, getWallpaperCache } from './data.js';
import { HMOS_ICONS } from './hmos-icons.js';
import { moveFocus, markOpener, openPanelFocus, closePanelFocus, anyPanelOpen, savePageFocus, restorePageFocus, focusElement } from './focus.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const icon = (n) => HMOS_ICONS[n] || '';
// 状态栏消息按钮图形：圆角气泡 + 三点 + 左下宽楔尾。官方 ic_public_message 的回勾细尾、
// ic_public_comments(_filled) 的斜尖尾在 20px 下都会读成一处"小凸起"，这里改用自绘字形，
// 尾部是成形的宽楔形，与状态栏其它线性图标（放大镜 / WLAN / 控制中心）风格一致
const NOTIF_BUBBLE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 4.5H16.5A4.5 4.5 0 0 1 21 9v2a4.5 4.5 0 0 1-4.5 4.5H9.9L6.3 19.3v-3.8h.2A4.5 4.5 0 0 1 3 11V9a4.5 4.5 0 0 1 4.5-4.5Z"/><circle cx="8.25" cy="10.2" r=".95" fill="currentColor" stroke="none"/><circle cx="12" cy="10.2" r=".95" fill="currentColor" stroke="none"/><circle cx="15.75" cy="10.2" r=".95" fill="currentColor" stroke="none"/></svg>';

// 官方图标注入（HarmonyOSIcons.sketch 提取）
function applyIcons() {
  const set = (sel, n) => { const el = $(sel); if (el) el.innerHTML = icon(n); };
  set('#btn-search', 'search');
  // WLAN 保留 HTML 里的线性图标，避免替换成实心图标后与其它状态图标不一致
  const ctl = $('#btn-control');
  if (ctl) ctl.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2.2"/><circle cx="8" cy="16" r="2.2"/></svg>';
  // 个人中心（Windows 账户）按钮：官方 ic_public_contacts 人形
  set('#avatar', 'contacts');
  // 消息按钮：自绘宽尾气泡 + 三点（与 index.html 内联图形一致）
  const nf = $('#btn-notif');
  if (nf) nf.innerHTML = NOTIF_BUBBLE_SVG + '<span id="notif-badge" class="badge" hidden></span>';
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
let menuOpener = null;    // 菜单弹出前的焦点，关闭后归还给遥控器
let organizing = false;   // 整理模式（TV 编辑页面）
let press = null;         // 当前按压会话（指针 OK 键）
let dragSess = null;      // 拖拽会话
let clickGuard = null;    // 长按后抑制误触 click
let keyHold = null;       // 键盘确认键长按
let lastDragTs = 0;       // 拖拽结束后短暂屏蔽切页手势

const PANEL_SEL = '#ctx-menu, #mini-prompt, #drawer, #folder-pop, #settings, #control-pop, #notif-pop, #search-pop, #organize-bar, #toast';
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
  // 焦点归还：遥控器关闭菜单后仍停在此前的图标上
  if (menuOpener && menuOpener.isConnected && menuOpener !== document.body) {
    try { menuOpener.focus({ preventScroll: true }); } catch { /* 忽略 */ }
  }
  menuOpener = null;
}
function showMenu(x, y, items, opts = {}) {
  closeMenu(); closeControl(); closeNotifs(); closeMenuOnlyOthers();
  const active = document.activeElement;
  menuOpener = active && active !== document.body ? active : null;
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
  if (!$('#search-pop').hidden) closeSearch();
  if (!$('#drawer').hidden) closeDrawer();
  if (!$('#folder-pop').hidden) closeFolder();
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
    { label: '自定义常驻 Dock', ico: 'view_grid', fn: () => openDrawer('dock') },
    { label: '更换壁纸…', ico: 'folder', fn: () => window.desktop.pickWallpaper() },
    { label: '新建拓展屏', ico: 'view_grid', fn: () => addExtPage() },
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
    get() { return dockFreqApps().map(a => a.path); },
    set(a) { dockApps = a; saveDock(); } },
  folder: { max: 9, label: '常用文件夹',
    get() { return folderCurrent().map(a => a.path); },
    set(a) { folderList = a; window.desktop.setSetting('folderApps', a); } },
  ext: { label: '拓展屏',
    get() { return currentExt() ? currentExt().apps.slice() : null; },
    set(a) { const p = currentExt(); if (p) { p.apps = a; savePages(); } } },
  wide: { label: '影视宽卡',
    get() { return videoList().map(a => a.path); },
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
  // 面板位于 zoom 舞台内：client 坐标需除以舞台缩放，否则非 100% 缩放下位置会二次偏移
  const s = stageScale();
  const r = p.getBoundingClientRect();
  const w = r.width / s, h = r.height / s;
  p.style.left = Math.min(Math.max(8, x / s), innerWidth / s - w - 8) + 'px';
  p.style.top = Math.min(Math.max(8, y / s - h - 8), innerHeight / s - h - 8) + 'px';
  input.focus(); input.select();
  const done = (ok) => { p.hidden = true; $('#mini-ok').onclick = null; input.onkeydown = null; if (ok) cb(input.value.trim()); };
  $('#mini-ok').onclick = () => done(true);
  input.onkeydown = (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
}
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#ctx-menu')) closeMenu();
  if (!e.target.closest('#mini-prompt')) $('#mini-prompt').hidden = true;
});
// 编辑页面工具条：卡片 / 常驻 Dock / 壁纸 / 完成
$('#ob-cards').addEventListener('click', () => openDrawer(currentExt() ? 'page' : 'folder'));
$('#ob-dock').addEventListener('click', () => openDrawer('dock'));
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
// 单色线性图标：emoji 在亮壁纸上色彩杂、破坏统一感
const WICON = {
  sun: '<circle cx="12" cy="12" r="3.6"/><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6"/>',
  cloud: '<path d="M7 16.5h9.2a3.3 3.3 0 0 0 .3-6.6A5.4 5.4 0 0 0 6.3 8.9 3.6 3.6 0 0 0 7 16.5z"/>',
  rain: '<path d="M7 14h9.2a3.3 3.3 0 0 0 .3-6.6A5.4 5.4 0 0 0 6.3 6.4 3.6 3.6 0 0 0 7 14z"/><path d="M8.4 16.6l-.9 2.4M12 16.6l-.9 2.4M15.6 16.6l-.9 2.4"/>',
  snow: '<path d="M7 14h9.2a3.3 3.3 0 0 0 .3-6.6A5.4 5.4 0 0 0 6.3 6.4 3.6 3.6 0 0 0 7 14z"/><path d="M8.4 16.6v2.6M7.4 17.2l2 1.4M9.4 17.2l-2 1.4M14.6 16.6v2.6M13.6 17.2l2 1.4M15.6 17.2l-2 1.4"/>',
  storm: '<path d="M7 14h9.2a3.3 3.3 0 0 0 .3-6.6A5.4 5.4 0 0 0 6.3 6.4 3.6 3.6 0 0 0 7 14z"/><path d="M11.6 15.6L9.9 18.6h2.5l-1.1 2.5"/>',
  fog: '<path d="M7 12.5h9.2a3.3 3.3 0 0 0 .3-6.6A5.4 5.4 0 0 0 6.3 4.9 3.6 3.6 0 0 0 7 12.5z"/><path d="M5.5 15.5h13M7.5 18.8h9"/>',
};
function weatherIcon(code) {
  let k = 'cloud';
  if (code === 0 || code === 1) k = 'sun';
  else if (code === 45 || code === 48) k = 'fog';
  else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) k = 'rain';
  else if ((code >= 71 && code <= 77) || code === 85 || code === 86) k = 'snow';
  else if (code >= 95) k = 'storm';
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${WICON[k]}</svg>`;
}

async function refreshWeather() {
  try {
    const w = await fetchWeather();
    const wi = $('#dl-wicon'), wt = $('#dl-wtemp');
    if (wi) wi.innerHTML = weatherIcon(w.code);
    if (wt) wt.textContent = `${w.temp}°`;
  } catch (e) {
    console.warn('weather failed:', e);
  }
}
refreshWeather();
setInterval(refreshWeather, 30 * 60 * 1000);

// ---------- 应用图标 ----------
let icons = {};
let drawerDirty = false; // 图标到位时抽屉若未打开，标记待刷新，首次打开再重建（省一次全量 DOM 构建）
window.desktop.onIconsReady((map) => {
  icons = map;
  if ($('#drawer').hidden) drawerDirty = true; else buildDrawer();
  buildDock(); buildFolders(); buildHome();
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
let musicApps = null;        // null = 自动匹配音乐应用；数组 = 用户指定（取第一个仍已安装的）
let media = { has: false };  // SMTC 音乐会话（主进程推送；has:false = 无播放态）
let videoMedia = { has: false }; // SMTC 视频会话（独立通道：影视宽卡的最小播放器）
let mediaEpoch = 0;          // 媒体状态版本号：用于校验乐观切换是否收到真实回执
let toggleTimer = 0;
function materializeVideoOrder() {
  if (!videoOrder) videoOrder = folderApps('video').map(a => a.path);
}
const allApps = () => [...appsData.dock, ...appsData.rest];
const knownPaths = () => new Set(allApps().map(a => a.path)); // 已安装应用集合，用于过滤卸载残留
const appByPath = (p) => allApps().find(a => a.path === p) || { name: p.split('\\').pop().replace(/\.lnk$/i, ''), path: p };
const pathsOf = (apps) => apps.map(a => a.path);
// 固定区域去重：Dock 常驻 > 影视卡 > 常用文件夹 > 最近使用；历史 Dock 按时间独立展示
function uniqueApps(paths, used = new Set(), max = Infinity) {
  const known = knownPaths(), out = [];
  for (const p of paths) {
    if (out.length >= max) break;
    if (!p || used.has(p) || !known.has(p)) continue;
    used.add(p); out.push(appByPath(p));
  }
  return out;
}
// 音乐卡唯一数据源：用户指定（musicApps）优先，失效或未指定时回退到自动匹配
function currentMusicApp() {
  for (const p of musicApps || []) {
    if (p && knownPaths().has(p)) return appByPath(p);
  }
  return folderApps('music')[0] || null;
}
function setMusicApp(app) {
  // 已显式指定同一应用：视为无变化，不重复写配置也不弹提示
  if (musicApps && musicApps.length === 1 && musicApps[0] === app.path) return false;
  musicApps = [app.path];
  window.desktop.setSetting('musicApps', musicApps);
  rebuildDesktop();
  toast(`音乐卡已切换为「${app.name}」`);
  return true;
}
function clearMusicApp() {
  if (!musicApps) return false;
  musicApps = null;
  window.desktop.setSetting('musicApps', null);
  rebuildDesktop();
  toast('音乐卡已恢复自动匹配');
  return true;
}
// 影视宽卡唯一数据源：自定义顺序优先，并排除已在 Dock 常驻区显示的应用
function videoList() {
  const used = new Set(pathsOf(dockFreqApps()));
  return uniqueApps(videoOrder || pathsOf(folderApps('video')), used, FOLDERS.video.max);
}
function addVideoApp(app) {
  materializeVideoOrder();
  if (videoList().some(a => a.path === app.path)) return toast('已在影视宽卡中');
  const current = videoList();
  // 已满时列出当前影视应用，选一个替换；取消时不做任何改动
  if (current.length >= FOLDERS.video.max) {
    showMenu(innerWidth / 2, innerHeight / 2, [
      ...current.map((old) => ({
        label: `替换「${old.name}」`, ico: 'add', fn: () => {
          detachFromOtherHome(app, 'video');
          materializeVideoOrder();
          videoOrder = pathsOf(videoList()).map((p) => p === old.path ? app.path : p);
          window.desktop.setSetting('videoApps', videoOrder);
          rebuildDesktop();
          toast(`已用「${app.name}」替换「${old.name}」`);
        },
      })),
      { label: '取消', ico: 'close', fn: () => {} },
    ], { title: `影视宽卡已满（${FOLDERS.video.max} 格）`, desc: `选择要替换为「${app.name}」的应用`, organize: false });
    return;
  }
  detachFromOtherHome(app, 'video');
  materializeVideoOrder();
  videoOrder = pathsOf(videoList());
  videoOrder.push(app.path);
  window.desktop.setSetting('videoApps', videoOrder);
  rebuildDesktop();
  toast(`已添加「${app.name}」到影视宽卡`);
}
function removeVideoApp(app) {
  materializeVideoOrder();
  videoOrder = pathsOf(videoList()).filter(p => p !== app.path);
  window.desktop.setSetting('videoApps', videoOrder);
  rebuildDesktop();
  toast(`已从影视宽卡移除「${app.name}」`);
}
// 恢复自动匹配：清空自定义顺序，回到内置词表匹配
function clearVideoOrder() {
  if (!videoOrder) return false;
  videoOrder = null;
  window.desktop.setSetting('videoApps', null);
  rebuildDesktop();
  toast('影视宽卡已恢复自动匹配');
  return true;
}
// 用新应用替换宽卡里的某个应用
function replaceVideoApp(oldApp, newApp) {
  if (!oldApp || !newApp || oldApp.path === newApp.path) return false;
  detachFromOtherHome(newApp, 'video');
  materializeVideoOrder();
  videoOrder = pathsOf(videoList()).map((p) => (p === oldApp.path ? newApp.path : p));
  window.desktop.setSetting('videoApps', videoOrder);
  rebuildDesktop();
  toast(`已用「${newApp.name}」替换「${oldApp.name}」`);
  return true;
}
// 抽屉进入「替换」模式：选中即替换
let videoReplaceTarget = null;
function openVideoReplace(app) {
  videoReplaceTarget = app;
  openDrawer('video-replace');
}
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
  return recentApps(1)[0] || null;
}
function recentApps(n) {
  const used = new Set(pathsOf([...dockFreqApps(), ...videoList(), ...folderCurrent()]));
  return uniqueApps(pathsOf(usageList), used, n);
}
function dropRecent(app) {
  window.desktop.removeUsage(app.path);
  usageList = usageList.filter(u => u.path !== app.path);
  buildHome(); buildDock();
  toast(`已从最近使用移除「${app.name}」`);
}
function folderCurrent() {
  const used = new Set(pathsOf([...dockFreqApps(), ...videoList()]));
  const paths = folderList || [...pathsOf(usageList), ...pathsOf(appsData.dock), ...pathsOf(allApps())];
  return uniqueApps(paths, used, 9);
}
function materializeFolder() {
  if (!folderList) folderList = folderCurrent().map(a => a.path);
}
// 添加即移动：从其他首页固定区域（Dock / 影视 / 常用文件夹）移出，保持不重复入口
function detachFromOtherHome(app, keep) {
  if (keep !== 'dock' && dockFreqApps().some(a => a.path === app.path)) {
    materializeDock();
    dockApps = pathsOf(dockFreqApps()).filter(p => p !== app.path);
    saveDock();
  }
  if (keep !== 'video' && videoList().some(a => a.path === app.path)) {
    materializeVideoOrder();
    videoOrder = pathsOf(videoList()).filter(p => p !== app.path);
    window.desktop.setSetting('videoApps', videoOrder);
  }
  if (keep !== 'folder' && folderCurrent().some(a => a.path === app.path)) {
    materializeFolder();
    folderList = folderList.filter(p => p !== app.path);
    window.desktop.setSetting('folderApps', folderList);
  }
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
const MUSIC_COVER_HTML = '<span class="music-cover"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/></svg></span>';
const ICO_MUSIC_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 16L16 8M9.5 8H16v6.5"/></svg>';
const ICO_MUSIC_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const ICO_MUSIC_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z"/></svg>';
const ICO_HW_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const ICO_HW_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z"/></svg>';
function mediaActive() {
  return !!(media && media.has && (media.status === 'playing' || media.status === 'paused' || media.status === 'changing'));
}
function sendMediaCommand(cmd) {
  if (!media || !media.has) return;
  if (cmd === 'toggle' && media.canPlayPause === false) return; // 会话不支持播放/暂停：不假装可切换
  window.desktop.mediaCommand(cmd);
  // 播放/暂停先乐观更新，不等下一轮 SMTC 轮询；随后到达的真实状态会覆盖纠正
  if (cmd === 'toggle' && (media.status === 'playing' || media.status === 'paused')) {
    media = { ...media, status: media.status === 'playing' ? 'paused' : 'playing' };
    const epoch = ++mediaEpoch;
    renderMusicCard();
    renderVideoCard();
    clearTimeout(toggleTimer);
    // 通用播放器兼容：部分软件接受命令但不刷新 SMTC / 不支持切换，超时用主进程最新真实状态回滚，避免图标卡在乐观态
    toggleTimer = setTimeout(async () => {
      if (epoch !== mediaEpoch) return;
      try {
        const s = await window.desktop.getMediaState();
        if (epoch !== mediaEpoch || !s) return;
        media = s.has ? s : { has: false };
        renderMusicCard();
        renderVideoCard();
      } catch { /* 忽略：下一轮状态推送会纠正 */ }
    }, 1300);
  }
}
// 音乐卡唯一渲染入口：launcher 态（打开应用/音乐库）与 SMTC 播放态共用同一批节点，只做增量更新
function renderMusicCard() {
  const musicApp = currentMusicApp();
  const active = mediaActive();
  const mArt = $('#music-art');
  // 主体：播放态有封面 → 112 封面；播放态无封面 → 中性音符封面（不借用可能无关的已绑定应用图标）；
  // 启动器态 → 已绑定/匹配到应用则 80 图标，否则音符封面
  let artSrc = '', isCover = false;
  if (active) {
    if (media.thumb) { artSrc = media.thumb; isCover = true; }
  } else if (musicApp) artSrc = icons[musicApp.path] || '';
  const curIco = mArt.querySelector('img.music-app-ico');
  if (artSrc) {
    mArt.querySelector('.music-cover')?.remove();
    if (curIco) {
      // 仅在地址变化时替换 src，避免每次刷新重建 <img> 造成重复请求与闪烁
      if (curIco.dataset.src !== artSrc) { curIco.src = artSrc; curIco.dataset.src = artSrc; }
      curIco.classList.toggle('is-cover', isCover);
    } else {
      const ico = document.createElement('img');
      ico.className = 'music-app-ico' + (isCover ? ' is-cover' : '');
      ico.alt = '';
      ico.dataset.src = artSrc;
      ico.src = artSrc;
      // 专辑封面加载失败（损坏的 data URL 等）：丢弃该封面回到应用图标/音符封面，不显示破图
      ico.addEventListener('error', () => {
        if (media && media.thumb && ico.dataset.src === media.thumb) {
          media = { ...media, thumb: '' };
          renderMusicCard();
        }
      });
      mArt.appendChild(ico);
    }
  } else {
    curIco?.remove();
    if (!mArt.querySelector('.music-cover')) mArt.innerHTML = MUSIC_COVER_HTML;
  }

  // 状态标签：播放态显示真实 SMTC 状态；launcher 态仅在未绑定应用时提示回退
  const tag = $('#music-tag');
  let statusText = '';
  if (active) statusText = media.status === 'playing' ? '播放中' : media.status === 'paused' ? '已暂停' : '切换中';
  if (active) {
    tag.textContent = statusText;
    tag.title = '';
  } else {
    tag.textContent = musicApp ? '' : '未绑定';
    tag.title = musicApp ? '' : '未匹配到音乐应用，将打开 Windows 音乐库';
  }

  const name = active ? (media.title || '正在播放') : (musicApp ? musicApp.name : '音乐库');
  const sub = active
    ? ([media.artist, media.album].filter(Boolean).join(' · ') || '正在播放')
    : (musicApp ? '点击打开音乐应用' : '浏览本地音乐');
  $('#music-name').textContent = name;
  $('#music-sub').textContent = sub;

  const playBtn = $('#music-play');
  const mode = active ? (media.status === 'playing' ? 'pause' : 'play') : 'open';
  if (playBtn.dataset.mode !== mode) {
    playBtn.dataset.mode = mode;
    playBtn.innerHTML = mode === 'pause' ? ICO_MUSIC_PAUSE : mode === 'play' ? ICO_MUSIC_PLAY : ICO_MUSIC_OPEN;
  }
  const playTitle = mode === 'pause' ? '暂停' : mode === 'play' ? '播放' : (musicApp ? `打开 ${musicApp.name}` : '打开 Windows 音乐库');
  playBtn.title = playTitle;
  playBtn.setAttribute('aria-label', playTitle);
  playBtn.disabled = active && media.canPlayPause === false;

  const prevBtn = $('#music-prev'), nextBtn = $('#music-next');
  if (prevBtn) prevBtn.hidden = !(active && media.canPrev);
  if (nextBtn) nextBtn.hidden = !(active && media.canNext);

  const card = $('#home-music');
  const aria = active
    ? `音乐 · ${statusText}：${name}${media.artist ? ' - ' + media.artist : ''}`
    : (musicApp ? `音乐 · ${musicApp.name}` : '音乐 · 未绑定');
  if (card.getAttribute('aria-label') !== aria) card.setAttribute('aria-label', aria);
}
// 显示名去掉位数/版本后缀（"PotPlayer 64 位" → "PotPlayer"），避免在窄标签里被截断
function shortAppName(n) {
  return String(n || '')
    .replace(/\s*[-–]?\s*(x86|x64|\d{2}\s*位|\d{2}\s*-?\s*bit|\d{2}-?bit)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
function mediaAppLabel(appId) {
  const raw = String(appId || '').trim();
  if (!raw) return '';
  return shortAppName(raw.split(/[!#]/).pop().replace(/\.(exe|app)$/i, ''));
}
// 播放来源：优先认出宽卡里的那个应用（"PotPlayerMini64.exe" → "PotPlayer"），否则退回 AUMID
function mediaSourceLabel(s, apps) {
  const id = String(s.app || '').toLowerCase();
  if (id) {
    const hit = apps.find((a) => {
      const n = a.name.toLowerCase();
      const key = n.split(/[\s(\u2010-\u2015_-]/)[0];   // 首词："PotPlayer 64 bit" → "potplayer"
      return (key.length >= 3 && id.includes(key)) || id.includes(n);
    });
    if (hit) return shortAppName(hit.name);
  }
  return mediaAppLabel(s.app);
}

// ---------- 影视宽卡：图标行 / 播放态 唯一渲染入口 ----------
let videoRenderKey = '';
function buildVideoIcons(apps) {
  const wi = $('#wide-icons');
  wi.innerHTML = '';
  wi.classList.toggle('few', apps.length <= 2);
  if (apps.length) {
    for (const app of apps) {
      const btn = miniIconButton(app, app.name, (e) => showMenu(e.clientX, e.clientY, [
        { label: '打开', ico: 'play', fn: () => launchApp(app) },
        { label: '替换为…', ico: 'add', fn: () => { closeMenu(); openVideoReplace(app); } },
        { label: '从影视宽卡移除', ico: 'delete', danger: true, fn: () => removeVideoApp(app) },
      ]));
      const name = document.createElement('span');
      name.className = 'wide-name';
      name.textContent = shortAppName(app.name);
      btn.appendChild(name);
      wi.appendChild(btn);
    }
  } else {
    const tip = document.createElement('div');
    tip.className = 'wide-empty';
    const a = document.createElement('button');
    a.className = 'wide-empty-ico mini-btn';
    a.title = '添加影视应用';
    a.setAttribute('aria-label', '添加影视应用');
    a.innerHTML = icon('add');
    a.addEventListener('click', (e) => { e.stopPropagation(); openDrawer('video'); });
    tip.appendChild(a);
    const s = document.createElement('span');
    s.textContent = '添加影视应用';
    tip.appendChild(s);
    wi.appendChild(tip);
  }
}
// ---------- 接管播放：把正在播的本地视频放进卡片里 ----------
let videoTakeover = false;      // 卡片是否正在播放视频（接管外部播放器）
let videoTakeoverUrl = '';      // 媒体协议的流式 URL
let videoTakeoverPlaying = false;
async function enterVideoTakeover() {
  const f = videoMedia && videoMedia.file;
  if (!f) { toast('未能解析到视频文件路径'); return; }
  const meta = await window.desktop.getMediaUrl(f);
  if (!meta || !meta.url) { toast('该视频无法在卡片内播放'); return; }
  videoTakeover = true;
  videoTakeoverUrl = meta.url;
  renderVideoCard();
  // 外部播放器暂停：避免两路解码同时占用 CPU/GPU
  window.desktop.mediaCommand('video-pause');
}
function exitVideoTakeover(resume) {
  if (!videoTakeover) return;
  videoTakeover = false;
  videoTakeoverUrl = '';
  const v = document.querySelector('#hw-video');
  if (v) { try { v.pause(); } catch { /* 忽略 */ } }
  renderVideoCard();
  if (resume !== false) window.desktop.mediaCommand('video-play');
}
// 秒 → mm:ss / h:mm:ss
function fmtTime(s) {
  s = Math.max(0, Math.round(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? h + ':' : '') + String(h ? m : m).padStart(h ? 2 : 1, '0') + ':' + String(ss).padStart(2, '0');
}
// 影视宽卡：最小播放器（微软媒体播放器精简模式）——海报 | 片名 + 传输键 | 进度条
function renderVideoCard() {
  const apps = videoList();
  const key = apps.map((a) => a.path).join('|');
  if (key !== videoRenderKey) { videoRenderKey = key; buildVideoIcons(apps); }
  const card = $('#home-wide');
  const wi = $('#wide-icons'), now = $('#hw-now'), tag = $('#hw-tag'), sub = $('#hw-sub');
  const v = videoMedia;
  if (v && v.has) {
    wi.hidden = true; now.hidden = false; tag.hidden = false;
    const playing = videoTakeover ? videoTakeoverPlaying : v.status === 'playing';
    const paused = videoTakeover ? !videoTakeoverPlaying : v.status === 'paused';
    tag.textContent = playing ? '播放中' : paused ? '已暂停' : '切换中';
    tag.className = 'hw-tag' + (playing ? ' is-playing' : '');
    sub.textContent = mediaSourceLabel(v, apps) || '正在播放';
    $('#hw-now-title').textContent = v.title || '正在播放';
    $('#hw-now-sub').textContent = [v.artist, v.album].filter(Boolean).join(' · ');
    // 海报：接管后由卡片内的 <video> 实时播放
    const poster = $('#hw-poster');
    let img = poster.querySelector('img');
    if (v.thumb && !videoTakeover) {
      if (!img) { img = document.createElement('img'); img.alt = ''; poster.insertBefore(img, poster.firstChild); }
      if (img.dataset.src !== v.thumb) { img.src = v.thumb; img.dataset.src = v.thumb; }
      poster.classList.add('has-img');
    } else if (img) { img.remove(); poster.classList.remove('has-img'); }
    const take = $('#hw-take');
    take.hidden = !(v.file && !videoTakeover);
    if (videoTakeover && videoTakeoverUrl) {
      let vid = poster.querySelector('video');
      if (!vid) {
        vid = document.createElement('video');
        vid.id = 'hw-video'; vid.muted = true; vid.loop = true; vid.playsInline = true; vid.crossOrigin = 'anonymous';
        vid.addEventListener('play', () => { videoTakeoverPlaying = true; renderVideoCard(); });
        vid.addEventListener('pause', () => { videoTakeoverPlaying = false; renderVideoCard(); });
        poster.insertBefore(vid, poster.firstChild);
      }
      // 只在首次挂载时起播：后续渲染不能把用户暂停的视频又播回来
      if (vid.dataset.src !== videoTakeoverUrl) {
        vid.src = videoTakeoverUrl; vid.dataset.src = videoTakeoverUrl;
        vid.play().catch(() => {});
      }
      poster.classList.add('has-video');
    } else {
      const vid = poster.querySelector('video');
      if (vid) { try { vid.pause(); } catch { /* 忽略 */ } }
      poster.classList.remove('has-video');
    }
    // 传输键：接管态控制卡片内的视频，否则控制外部播放器
    const play = $('#hw-play');
    const on = videoTakeover ? videoTakeoverPlaying : playing;
    const mode = on ? 'pause' : 'play';
    if (play.dataset.mode !== mode) { play.dataset.mode = mode; play.innerHTML = mode === 'pause' ? ICO_HW_PAUSE : ICO_HW_PLAY; }
    play.title = on ? '暂停' : '播放';
    play.setAttribute('aria-label', play.title);
    play.disabled = videoTakeover ? false : v.canPlayPause === false;
    $('#hw-prev').hidden = videoTakeover ? true : !v.canPrev;
    $('#hw-next').hidden = videoTakeover ? true : !v.canNext;
    // 进度条
    const dur = Math.max(0, Math.round(v.duration || 0));
    const pos = Math.max(0, Math.round(v.position || 0));
    const prog = $('#hw-progress');
    prog.hidden = !(dur > 0);
    if (dur > 0) {
      $('#hw-bar-fill').style.width = Math.min(100, Math.round(pos / dur * 100)) + '%';
      $('#hw-pos').textContent = fmtTime(pos);
      $('#hw-dur').textContent = fmtTime(dur);
    }
    card.setAttribute('aria-label', `影视 · ${tag.textContent}：${v.title || ''}`);
  } else {
    wi.hidden = false; now.hidden = true; tag.hidden = true;
    sub.textContent = apps.length ? `${apps.length} 个影视应用` : '未添加应用';
    card.setAttribute('aria-label', apps.length ? `影视 · ${apps.length} 个应用` : '影视 · 未添加应用');
  }
}
function buildHome() {
  // ---- 影视宽卡：图标行 / SMTC 播放态统一由 renderVideoCard() 增量渲染 ----
  renderVideoCard();

  // ---- 音乐卡：launcher 态 / SMTC 播放态统一由 renderMusicCard() 增量渲染 ----
  renderMusicCard();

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
  if (recents.length) hi.appendChild(miniIconButton(recents[0], `打开 ${recents[0].name}`, (e) => showMenu(e.clientX, e.clientY, [
    { label: '打开', ico: 'play', fn: () => launchApp(recents[0]) },
    { label: '添加到常用文件夹', ico: 'add', fn: () => addFolderApp(recents[0]) },
    { sep: true },
    { label: '不再显示', ico: 'delete', danger: true, fn: () => dropRecent(recents[0]) },
  ])));
  else { const d = document.createElement('div'); d.className = 'tile'; d.innerHTML = icon('view_grid'); hi.appendChild(d); }
  const hl = $('#hs-list');
  hl.innerHTML = '';
  for (const app of recents.slice(1, 3)) hl.appendChild(miniIconButton(app, app.name, (e) => {
    showMenu(e.clientX, e.clientY, [
      { label: '打开', ico: 'play', fn: () => launchApp(app) },
      { label: '添加到常用文件夹', ico: 'add', fn: () => addFolderApp(app) },
      { sep: true },
      { label: '不再显示', ico: 'delete', danger: true, fn: () => dropRecent(app) },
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
        { label: '添加应用到文件夹', ico: 'add', fn: () => openDrawer('folder') },
        { label: '从文件夹移除', ico: 'delete', danger: true, fn: () => {
          materializeFolder();
          folderList = folderList.filter(p => p !== app.path);
          window.desktop.setSetting('folderApps', folderList);
          rebuildDesktop();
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
// 影视宽卡只展示应用图标，不再提供“全部”入口；点击卡片空白处不打开列表
// 文件夹卡片空白处：进入管理抽屉，避免只能点小图标
$('#home-folder').addEventListener('click', (e) => {
  if (!organizing && e.target === e.currentTarget) openDrawer('folder');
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
function openMusicHome() {
  const app = currentMusicApp();
  if (app) launchApp(app); else window.desktop.openMusic();
}
$('#home-music').addEventListener('click', (e) => {
  if (!e.target.closest('.hs-play, .music-skip')) openMusicHome();
});
$('#home-music').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.target.closest('button')) return; // 卡内按钮由自身 click 处理（播放/暂停/切歌/打开）
  e.preventDefault(); openMusicHome();
});
$('#music-play').addEventListener('click', (e) => {
  e.stopPropagation();
  if (mediaActive()) sendMediaCommand('toggle'); else openMusicHome();
});
$('#music-prev').addEventListener('click', (e) => { e.stopPropagation(); sendMediaCommand('prev'); });
$('#music-next').addEventListener('click', (e) => { e.stopPropagation(); sendMediaCommand('next'); });
// 影视宽卡传输条：命令走独立的视频通道（video- 前缀），与音乐卡互不影响
function sendVideoCommand(cmd) {
  if (!videoMedia || !videoMedia.has) return;
  if (cmd === 'toggle' && videoMedia.canPlayPause === false) return;
  window.desktop.mediaCommand('video-' + cmd);
  if (cmd === 'toggle' && (videoMedia.status === 'playing' || videoMedia.status === 'paused')) {
    videoMedia = { ...videoMedia, status: videoMedia.status === 'playing' ? 'paused' : 'playing' };
    renderVideoCard();
  }
}
$('#hw-play').addEventListener('click', (e) => {
  e.stopPropagation();
  if (videoTakeover) {          // 接管态：控制卡片内的视频
    const v = document.querySelector('#hw-video');
    if (!v) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
    return;
  }
  sendVideoCommand('toggle');
});
$('#hw-prev').addEventListener('click', (e) => { e.stopPropagation(); sendVideoCommand('prev'); });
$('#hw-next').addEventListener('click', (e) => { e.stopPropagation(); sendVideoCommand('next'); });
$('#hw-take').addEventListener('click', (e) => { e.stopPropagation(); enterVideoTakeover(); });
// SMTC 状态由主进程推送：播放态切换成歌曲信息 + 封面 + 播放/暂停/切歌，空态回落到 launcher 态
window.desktop.onMediaState((s) => {
  mediaEpoch++;
  clearTimeout(toggleTimer);
  media = (s && s.has) ? s : { has: false };
  videoMedia = (s && s.video && s.video.has) ? s.video : { has: false };
  if (!videoMedia.has && videoTakeover) exitVideoTakeover(false);
  renderMusicCard();
  renderVideoCard();
});
window.desktop.getMediaState().then((s) => {
  if (!s) return;
  if (s.has && !media.has) { media = s; renderMusicCard(); }
  if (s.video && s.video.has && !videoMedia.has) { videoMedia = s.video; renderVideoCard(); }
}).catch(() => {});
// 冒烟自检：仅 smoke 模式注入媒体状态，用于验证影视宽卡播放态（生产环境不暴露）
if (new URLSearchParams(location.search).has('smoke')) {
  window.__mtMedia = (s) => { media = (s && s.has) ? s : { has: false }; renderMusicCard(); renderVideoCard(); };
  window.__mtVideo = (s) => { videoMedia = (s && s.has) ? s : { has: false }; renderVideoCard(); };
}
window.desktop.getDeviceInfo().then(info => {
  if (info?.username) {
    $('#avatar').title = `Windows 账户：${info.username}`;
    $('#avatar').setAttribute('aria-label', `Windows 账户：${info.username}`);
  }
});

// ---------- 右上角功能对接 ----------
function applyNetwork(n) {
  const b = $('#btn-network');
  b.classList.toggle('off', n.connected === false && !n.unknown);
  b.title = n.connected
    ? `已连接：${n.ssid || 'WLAN'}${n.signal != null ? `（信号 ${n.signal}%）` : ''} · 点击打开网络设置`
    : (n.unknown ? '网络状态暂不可用 · 点击打开网络设置' : 'WLAN 未连接 · 点击打开网络设置');
}
async function refreshNetwork() {
  // 复用主进程快捷状态缓存（主进程按可见性周期采集并推送），不再单独轮询
  const { net: n } = await window.desktop.getQuickState();
  applyNetwork(n);
}
refreshNetwork();
// 主进程 computeQuick 完成后推送结果：替代 30s 轮询，控制中心打开时同步刷新
window.desktop.onQuickState((s) => {
  applyNetwork(s.net);
  if (!$('#control-pop').hidden) applyQuick(s);
});
$('#btn-network').addEventListener('click', () => launch('ms-settings:network-wifi', '网络'));
$('#avatar').addEventListener('click', () => launch('ms-settings:yourinfo', '账户'));
$('#set-win-settings').addEventListener('click', () => launch('ms-settings:', 'Windows 设置'));

// ---------- Dock（常用区可自定义 + 右区=使用历史） ----------
const DOCK_MAX = 5; // Vision 单组 ≤6（含全部应用键）
function dockFreqApps() {
  return uniqueApps(dockApps || pathsOf(appsData.dock), new Set(), DOCK_MAX);
}
// 历史 Dock 是独立时间线：显示真实最近使用，可与常驻区或首页卡片重复
function dockHistoryApps() {
  const known = knownPaths(), seen = new Set(), out = [];
  for (const u of usageList) {
    if (out.length >= 3) break;
    if (!known.has(u.path) || seen.has(u.path)) continue;
    seen.add(u.path); out.push({ ...appByPath(u.path), ts: u.ts });
  }
  return out;
}
function formatHistoryTime(ts) {
  const d = new Date(ts), now = new Date();
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const dayKey = (x) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(now)) return `今天 ${time}`;
  if (dayKey(d) === dayKey(yesterday)) return `昨天 ${time}`;
  const date = d.getFullYear() === now.getFullYear() ? `${d.getMonth() + 1}月${d.getDate()}日` : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  return `${date} ${time}`;
}
function materializeDock() {
  if (!dockApps) dockApps = dockFreqApps().map(a => a.path);
}
function saveDock() { window.desktop.setSetting('dockApps', dockApps); }
function dockButton(app, zone) { // zone: 'freq' | 'usage'
  const b = document.createElement('button');
  b.className = 'dock-item';
  b.dataset.name = app.name;
  b.dataset.path = app.path;
  b.title = app.name + (zone === 'usage' && app.ts ? ` · 最近打开 ${formatHistoryTime(app.ts)}` : '');
  b.setAttribute('aria-label', b.title);
  fillIcon(b, app);
  b.addEventListener('click', () => launchApp(app));
  bindLongPress(b, (e) => { e.stopPropagation(); showDockMenu(e, app, zone); });
  return b;
}
function showDockMenu(e, app, zone) {
  const items = [{ label: '打开', ico: 'play', fn: () => launchApp(app) }];
  if (zone === 'freq') {
    items.push(
      { label: '自定义常驻 Dock', ico: 'add', fn: () => openDrawer('dock') },
      { sep: true },
      { label: '左移', ico: 'arrow_left', fn: () => { materializeDock(); const i = dockApps.indexOf(app.path); if (i > 0) { dockApps.splice(i, 1); dockApps.splice(i - 1, 0, app.path); saveDock(); buildDock(); } } },
      { label: '右移', ico: 'arrow_right', fn: () => { materializeDock(); const i = dockApps.indexOf(app.path); if (i >= 0 && i < dockApps.length - 1) { dockApps.splice(i, 1); dockApps.splice(i + 1, 0, app.path); saveDock(); buildDock(); } } },
      { sep: true },
      { label: '从 Dock 移除', ico: 'delete', danger: true, fn: () => removeDockApp(app) },
    );
  } else if (zone === 'usage') {
    items.push({ sep: true }, { label: '不再显示', ico: 'delete', danger: true, fn: () => {
      window.desktop.removeUsage(app.path);
      usageList = usageList.filter(u => u.path !== app.path);
      buildDock(); buildHome();
      toast(`已从历史移除「${app.name}」`);
    } });
  } else {
    items.push({ label: '浏览全部应用', ico: 'view_grid', fn: () => openDrawer(false) });
  }
  showMenu(e.clientX, e.clientY, items);
}
function buildDock() {
  const freq = $('#dock-freq');
  freq.innerHTML = '';
  for (const app of dockFreqApps()) freq.appendChild(dockButton(app, 'freq'));
  const all = document.createElement('button');
  all.className = 'dock-item';
  all.dataset.name = '全部应用';
  all.innerHTML = icon('view_grid');
  all.addEventListener('click', () => openDrawer(false));
  freq.appendChild(all);

  // 历史区按时间独立展示，不参与首页固定区域去重
  const rec = $('#dock-recent');
  rec.innerHTML = '';
  const recentUsage = dockHistoryApps();
  $('#dock-sep').hidden = recentUsage.length === 0;
  for (const app of recentUsage) rec.appendChild(dockButton(app, 'usage'));
}
function addDockApp(app) {
  materializeDock();
  if (dockFreqApps().some(a => a.path === app.path)) { toast('已在常驻 Dock 中'); return false; }
  dockApps = pathsOf(dockFreqApps());
  if (dockApps.length >= DOCK_MAX) { toast(`常驻 Dock 最多 ${DOCK_MAX} 个，请先移除一个`); return false; }
  // 全局添加即移动：从其他首页固定区域移除，避免关闭选择器后仍出现重复入口
  if (folderCurrent().some(a => a.path === app.path)) {
    materializeFolder();
    folderList = folderList.filter(p => p !== app.path);
    window.desktop.setSetting('folderApps', folderList);
  }
  if (videoList().some(a => a.path === app.path)) {
    materializeVideoOrder();
    videoOrder = videoOrder.filter(p => p !== app.path);
    window.desktop.setSetting('videoApps', videoOrder);
  }
  dockApps.push(app.path);
  saveDock(); rebuildDesktop();
  toast(`已添加「${app.name}」到常驻 Dock`);
  return true;
}
function removeDockApp(app) {
  materializeDock();
  dockApps = pathsOf(dockFreqApps()).filter(p => p !== app.path);
  saveDock(); rebuildDesktop();
  toast(`已从常驻 Dock 移除「${app.name}」`);
  return true;
}

// ---------- 抽屉（搜索 + 三目标添加模式） ----------
let drawerQuery = '';
let pickTarget = null; // null | 'page' | 'dock' | 'folder' | 'video' | 'video-replace' | 'music'
const PICK_TITLES = { page: '添加到拓展页', dock: '自定义常驻 Dock', folder: '添加到常用文件夹', video: '添加到影视宽卡', music: '更换音乐应用' };
function buildDrawer() {
  const grid = $('#drawer-grid');
  const dockMode = pickTarget === 'dock';
  const musicMode = pickTarget === 'music';
  const videoMode = pickTarget === 'video' || pickTarget === 'video-replace';
  const dockSet = new Set(dockMode ? pathsOf(dockFreqApps()) : []);
  const inCardSet = new Set(videoMode ? pathsOf(videoList()) : []);
  const inDockSet = new Set(videoMode ? pathsOf(dockFreqApps()) : []);
  // 显式指定且仍已安装的应用算“已选中”；未指定时高亮落在「自动匹配」行
  const explicitMusic = !!(musicApps && musicApps.length);
  const pickedMusic = musicMode && explicitMusic
    ? ((musicApps || []).find(p => p && knownPaths().has(p)) || null)
    : null;
  grid.classList.toggle('dock-picker', dockMode);
  grid.classList.toggle('music-picker', musicMode);
  grid.classList.toggle('video-picker', videoMode);
  if (dockMode) $('#drawer-title').textContent = `常驻 Dock ${dockSet.size}/${DOCK_MAX}`;
  grid.innerHTML = '';
  if (musicMode) {
    const autoApp = folderApps('music')[0] || null;
    const autoOn = !explicitMusic;
    const auto = document.createElement('button');
    auto.type = 'button';
    auto.className = 'drawer-auto' + (autoOn ? ' is-picked' : '');
    auto.title = autoOn ? '当前为自动匹配' : '取消指定应用，恢复按内置顺序自动匹配';
    auto.setAttribute('aria-pressed', String(autoOn));
    auto.innerHTML = `<span class="drawer-auto-ico">${icon('refresh')}</span><span class="drawer-auto-main"><span class="drawer-auto-title">自动匹配</span><span class="drawer-auto-sub"></span></span><span class="drawer-auto-check">✓</span>`;
    auto.querySelector('.drawer-auto-sub').textContent = autoApp
      ? `按内置顺序匹配，当前匹配到：${autoApp.name}`
      : '按内置顺序匹配；当前未找到音乐应用，将打开 Windows 音乐库';
    auto.addEventListener('click', () => { if (autoOn) return; closeDrawer(); clearMusicApp(); });
    grid.appendChild(auto);
  }
  if (videoMode) {
    const autoApp = folderApps('video')[0] || null;
    const autoOn = !videoOrder;
    const auto = document.createElement('button');
    auto.type = 'button';
    auto.className = 'drawer-auto' + (autoOn ? ' is-picked' : '');
    auto.title = autoOn ? '当前为自动匹配' : '取消指定应用，恢复按内置顺序自动匹配';
    auto.setAttribute('aria-pressed', String(autoOn));
    auto.innerHTML = `<span class="drawer-auto-ico">${icon('refresh')}</span><span class="drawer-auto-main"><span class="drawer-auto-title">自动匹配</span><span class="drawer-auto-sub"></span></span><span class="drawer-auto-check">✓</span>`;
    auto.querySelector('.drawer-auto-sub').textContent = autoApp
      ? `按内置顺序匹配，当前匹配到：${shortAppName(autoApp.name)}`
      : '按内置顺序匹配；当前未找到影视应用';
    auto.addEventListener('click', () => { if (autoOn) return; closeDrawer(); clearVideoOrder(); });
    grid.appendChild(auto);
  }
  const q = drawerQuery.trim().toLowerCase();
  const list = allApps().filter(a => !q || a.name.toLowerCase().includes(q));
  for (const app of list) {
    const b = document.createElement('button');
    b.className = 'drawer-app';
    b.dataset.path = app.path;   // 便于定位/测试与后续扩展
    b.dataset.name = app.name;
    if (dockMode) {
      const selected = dockSet.has(app.path);
      b.classList.toggle('is-dock', selected);
      b.setAttribute('aria-pressed', String(selected));
      b.title = selected ? '点击移出常驻 Dock' : '点击加入常驻 Dock';
    } else if (musicMode) {
      const selected = pickedMusic === app.path;
      b.classList.toggle('is-picked', selected);
      b.setAttribute('aria-pressed', String(selected));
      b.title = selected ? '当前音乐卡应用' : '设为音乐卡应用';
    } else if (videoMode) {
      const inCard = inCardSet.has(app.path);
      const inDock = inDockSet.has(app.path);
      b.classList.toggle('is-incard', inCard);
      b.classList.toggle('is-dockapp', !inCard && inDock);
      b.title = inCard ? '已在影视宽卡中' : inDock ? '已在 Dock 常用区显示，不会出现在影视宽卡' : '添加到影视宽卡';
    }
    b.appendChild(makeTile(app));
    const s = document.createElement('span');
    s.textContent = app.name;
    b.appendChild(s);
    b.addEventListener('click', () => {
      if (pickTarget === 'page') addAppToPage(app);
      else if (pickTarget === 'video') addVideoApp(app);
      else if (pickTarget === 'video-replace') {
        const old = videoReplaceTarget; videoReplaceTarget = null;
        closeDrawer();
        if (old) replaceVideoApp(old, app);
      }
      else if (dockMode) {
        const changed = dockSet.has(app.path) ? removeDockApp(app) : addDockApp(app);
        if (!changed) return;
        const top = grid.scrollTop;
        buildDrawer();
        grid.scrollTop = top;
        [...grid.querySelectorAll('.drawer-app')].find(el => el.dataset.path === app.path)?.focus({ preventScroll: true });
      }
      else if (pickTarget === 'folder') addFolderApp(app);
      else if (pickTarget === 'music') {
        if (pickedMusic === app.path) return; // 已是当前指定应用：保持抽屉，不重复写配置/提示
        closeDrawer(); setMusicApp(app);
      }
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
let drawerT = 0;
$('#drawer-search').addEventListener('input', (e) => {
  drawerQuery = e.target.value;
  clearTimeout(drawerT); // 逐字符重绘整个网格开销大，合并为一次
  drawerT = setTimeout(buildDrawer, 120);
});
function openDrawer(target) {
  markOpener();
  pickTarget = target || null;
  $('#drawer-title').textContent = pickTarget === 'video-replace'
    ? `替换「${videoReplaceTarget ? shortAppName(videoReplaceTarget.name) : ''}」`
    : (pickTarget ? PICK_TITLES[pickTarget] : '全部应用');
  $('#drawer').hidden = false;
  $('#organize-bar').hidden = true; // 抽屉打开时避免整理工具条遮挡标题与搜索栏
  const search = $('#drawer-search');
  search.placeholder = pickTarget === 'dock' ? '搜索全部应用，点击添加或移除…'
    : pickTarget === 'music' ? '搜索应用，点击设为音乐卡应用…'
    : pickTarget === 'video-replace' ? '搜索应用，点击替换…'
    : pickTarget === 'video' ? '搜索应用，点击添加到影视宽卡…' : '搜索应用…';
  $('#drawer-close').title = pickTarget === 'dock' || pickTarget === 'music' ? '完成 (Esc)' : '关闭 (Esc)';
  if (drawerQuery) { drawerQuery = ''; search.value = ''; } // 每次打开回到全量列表
  drawerDirty = false;
  buildDrawer(); // 模式会改变每行的点击行为与选中态，打开时始终重建
  openPanelFocus('#drawer', search, true); // 抽屉始终先聚焦搜索框
}
function closeDrawer() {
  if ($('#drawer').hidden) return;
  $('#drawer').hidden = true;
  pickTarget = null;
  $('#organize-bar').hidden = !organizing;
  closePanelFocus();          // 隐藏后再归还焦点，避免焦点落到 body
}
$('#drawer-close').addEventListener('click', closeDrawer);
$('#drawer').addEventListener('click', (e) => { if (e.target.id === 'drawer') closeDrawer(); });

// ---------- 全局搜索（Ctrl+K）：应用 / 操作 / 设置 / 页面 ----------
// 命令面板式：输入即时过滤，结果按语义分组；遥控器 ↑↓ + 确认键直达
// 搜索行图标：与 sketch 一致的 1.8px 描边系统图标（避免实心字形的重量感）
const SICON = {
  apps: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="6.6" height="6.6" rx="1.6"/><rect x="13.4" y="4" width="6.6" height="6.6" rx="1.6"/><rect x="4" y="13.4" width="6.6" height="6.6" rx="1.6"/><rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.6"/></svg>',
  windows: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="3.5" width="7.6" height="7.6" rx="1.2"/><rect x="12.9" y="3.5" width="7.6" height="7.6" rx="1.2"/><rect x="3.5" y="12.9" width="7.6" height="7.6" rx="1.2"/><rect x="12.9" y="12.9" width="7.6" height="7.6" rx="1.2"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2.1"/><circle cx="8" cy="16" r="2.1"/></svg>',
  wifi: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2.5 9a15 15 0 0 1 19 0M5.5 12.5a10 10 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.2" r="1.05" fill="currentColor" stroke="none"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2.4"/><circle cx="9" cy="10" r="1.5"/><path d="M4.5 17l4.3-4.3 3 3L15 11.5l4.5 4.5"/></svg>',
  move: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8.5a6 6 0 0 0-12 0c0 6.3-2.5 7.5-2.5 7.5h17S18 14.8 18 8.5z"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/></svg>',
  dock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="4" width="17" height="4.6" rx="1.4"/><rect x="4.5" y="12.5" width="4" height="6" rx="1.2"/><rect x="10" y="12.5" width="4" height="6" rx="1.2"/><rect x="15.5" y="12.5" width="4" height="6" rx="1.2"/></svg>',
  monitor: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4.5" width="18" height="12.5" rx="2"/><path d="M9 21h6M12 17v4"/></svg>',
  layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
};
const SEARCH_ACTIONS = [
  { title: '桌面设置', sub: '外观 · 壁纸 · 桌面行为', group: '设置', ico: 'settings', kw: '设置 桌面 外观 毛玻璃 追光 开机自启', fn: () => openSettings() },
  { title: 'Windows 设置', sub: '系统设置入口', group: '设置', ico: 'windows', kw: 'windows 系统 设置', fn: () => launch('ms-settings:', 'Windows 设置') },
  { title: '网络设置', sub: 'WLAN · 网络连接', group: '设置', ico: 'wifi', kw: 'wlan wifi 无线 网络', fn: () => launch('ms-settings:network-wifi', '网络') },
  { title: '蓝牙设置', sub: '蓝牙设备连接', group: '设置', ico: 'bt', kw: '蓝牙 设备 bt', fn: () => launch('ms-settings:bluetooth', '蓝牙') },
  { title: '夜间光', sub: '护眼模式', group: '设置', ico: 'eye', kw: '护眼 夜间 亮度 眼睛', fn: () => launch('ms-settings:nightlight', '夜间光') },
  { title: '更换壁纸…', sub: '选择本地图片或视频', group: '操作', ico: 'image', kw: '壁纸 背景 图片 视频 桌面', fn: () => window.desktop.pickWallpaper() },
  { title: '恢复默认壁纸', sub: '回到内置壁纸', group: '操作', ico: 'refresh', kw: '壁纸 恢复 默认 背景', fn: () => window.desktop.clearWallpaper() },
  { title: '新建拓展屏', sub: '添加一页常用应用', group: '操作', ico: 'add', kw: '拓展 屏 页面 新建 添加', fn: () => addExtPage() },
  { title: '整理桌面', sub: '拖动图标调整布局', group: '操作', ico: 'move', kw: '整理 桌面 编辑 布局 排序', fn: () => enterOrganize() },
  { title: '全部应用', sub: '浏览已安装应用', group: '操作', ico: 'apps', kw: '应用 全部 列表 安装', fn: () => openDrawer(false) },
  { title: '控制中心', sub: 'WLAN · 蓝牙 · 亮度 · 音量', group: '操作', ico: 'sliders', kw: '控制 中心 音量 亮度 快捷', fn: () => openControl() },
  { title: '通知中心', sub: '查看系统与应用通知', group: '操作', ico: 'bell', kw: '通知 消息 提醒', fn: () => openNotifs() },
  { title: '管理常用文件夹', sub: '首页 3×3 应用格子', group: '操作', ico: 'folder', kw: '文件夹 常用 管理', fn: () => openDrawer('folder') },
  { title: '显示原桌面', sub: '临时回到 Windows 桌面', group: '操作', ico: 'monitor', kw: '原桌面 windows 最小化', fn: () => window.desktop.showOriginalDesktop() },
  { title: '恢复已删卡片', sub: '找回首页被删除的卡片', group: '操作', ico: 'refresh', kw: '卡片 恢复 删除 首页', fn: () => restoreAllCards() },
];
const SEARCH_ORDER = ['应用', '操作', '设置', '页面'];
const SEARCH_HOT = ['桌面设置', '更换壁纸…', '全部应用', '整理桌面', '控制中心', '新建拓展屏'];
// 与 sketch 搜索组件一致的细线图标（描边而非实心字形）
const ICO_LINE_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
const ICO_LINE_CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>';
let searchQuery = '';
let searchT = 0;

const norm = (s) => (s || '').toLowerCase();
function appendHighlight(parent, text, q) {
  if (!q) { parent.textContent = text; return; }
  const src = text.toLowerCase();
  let from = 0, idx = src.indexOf(q, from);
  if (idx < 0) { parent.textContent = text; return; }
  while (idx >= 0) {
    if (idx > from) parent.appendChild(document.createTextNode(text.slice(from, idx)));
    const m = document.createElement('mark');
    m.textContent = text.slice(idx, idx + q.length);
    parent.appendChild(m);
    from = idx + q.length;
    idx = src.indexOf(q, from);
  }
  if (from < text.length) parent.appendChild(document.createTextNode(text.slice(from)));
}
function searchGroup(title) {
  const d = document.createElement('div');
  d.className = 'search-group-title';
  d.textContent = title;
  $('#search-body').appendChild(d);
}
function addSearchItem({ title, sub, app, ico, q, fn }) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'search-item';
  if (app) b.appendChild(makeTile(app));
  else {
    const s = document.createElement('span');
    s.className = 'si-ico';
    s.innerHTML = SICON[ico] || icon(ico || 'more');
    b.appendChild(s);
  }
  const main = document.createElement('span');
  main.className = 'si-main';
  const t = document.createElement('span');
  t.className = 'si-title';
  appendHighlight(t, title, q);
  main.appendChild(t);
  if (sub) {
    const d = document.createElement('span');
    d.className = 'si-sub';
    d.textContent = sub;
    main.appendChild(d);
  }
  b.appendChild(main);
  const go = document.createElement('span');
  go.className = 'si-go';
  go.innerHTML = ICO_LINE_CHEV;
  b.appendChild(go);
  b.addEventListener('click', () => { closeSearch(); fn(); });
  $('#search-body').appendChild(b);
}
// 页面分组：首页兼容“主页 / home”等口语
function searchPageItems(q) {
  return pages().map((p, i) => ({ p, i })).filter(({ p, i }) => !q
    || p.name.toLowerCase().includes(q)
    || (i === 0 && (['首页', '主页', 'home'].some(k => k.includes(q) || q.includes(k)))));
}
function renderSearch() {
  const body = $('#search-body');
  body.innerHTML = '';
  const raw = searchQuery.trim();
  const q = norm(raw);

  if (!q) {
    searchGroup('快捷操作');
    for (const title of SEARCH_HOT) {
      const a = SEARCH_ACTIONS.find(x => x.title === title);
      if (a) addSearchItem({ ...a, q: '' });
    }
    searchGroup('页面');
    for (const { p, i } of searchPageItems('')) {
      addSearchItem({ title: p.name, sub: i === 0 ? '桌面首页' : `拓展屏 · 第 ${i + 1} 页`, ico: 'layers', q: '', fn: () => switchPage(i) });
    }
    return;
  }

  const apps = allApps().filter(a => a.name.toLowerCase().includes(q)).slice(0, 8);
  const acts = SEARCH_ACTIONS.filter(a => `${a.title} ${a.sub} ${a.kw}`.toLowerCase().includes(q));
  const pgs = searchPageItems(q).slice(0, 6);
  const groups = {
    应用: apps,
    操作: acts.filter(a => a.group === '操作').slice(0, 8),
    设置: acts.filter(a => a.group === '设置').slice(0, 8),
    页面: pgs,
  };
  const total = apps.length + acts.length + pgs.length;

  if (!total) {
    const emp = document.createElement('div');
    emp.id = 'search-empty';
    const ic = document.createElement('div');
    ic.className = 'se-ico';
    ic.innerHTML = ICO_LINE_SEARCH;
    const t = document.createElement('div');
    t.textContent = `没有找到「${raw}」`;
    const sub = document.createElement('div');
    sub.className = 'se-sub';
    sub.textContent = '试试搜索：设置、壁纸、拓展屏、全部应用';
    emp.append(ic, t, sub);
    body.appendChild(emp);
    const chips = document.createElement('div');
    chips.id = 'search-chips';
    for (const s of ['设置', '壁纸', '拓展屏', '全部应用']) {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'search-chip';
      c.textContent = s;
      c.addEventListener('click', () => {
        searchQuery = s;
        $('#search-input').value = s;
        renderSearch();
        focusElement($('#search-input'));
      });
      chips.appendChild(c);
    }
    body.appendChild(chips);
    return;
  }

  for (const g of SEARCH_ORDER) {
    const list = groups[g];
    if (!list || !list.length) continue;
    searchGroup(g);
    if (g === '应用') {
      for (const app of list) addSearchItem({ title: app.name, sub: '已安装应用', app, q, fn: () => launchApp(app) });
    } else if (g === '页面') {
      for (const { p, i } of list) addSearchItem({ title: p.name, sub: i === 0 ? '桌面首页' : `拓展屏 · 第 ${i + 1} 页`, ico: 'layers', q, fn: () => switchPage(i) });
    } else {
      for (const a of list) addSearchItem({ ...a, q });
    }
  }
}
function openSearch(initial = '') {
  closeMenu();
  closeDrawer(); closeFolder(); closeSettings(); closeControl(); closeNotifs();
  markOpener();
  searchQuery = initial;
  $('#search-input').value = initial;
  $('#search-pop').hidden = false;
  renderSearch();
  openPanelFocus('#search-pop', '#search-input', true);
}
function closeSearch() {
  if ($('#search-pop').hidden) return;
  const input = $('#search-input');
  $('#search-pop').hidden = true;
  closePanelFocus();
  searchQuery = '';   // 下次打开回到推荐
  input.value = '';
  clearTimeout(searchT);
}
$('#search-input').addEventListener('input', (e) => {
  searchQuery = e.target.value;
  clearTimeout(searchT); // 逐字符重建结果开销大，合并为一次
  searchT = setTimeout(renderSearch, 80);
});
$('#search-close').addEventListener('click', closeSearch);
$('#search-pop').addEventListener('click', (e) => { if (e.target.id === 'search-pop') closeSearch(); });

// ---------- 文件夹自定义 ----------
function addFolderApp(app) {
  materializeFolder();
  if (folderCurrent().some(a => a.path === app.path)) return toast('已在文件夹中');
  const current = folderCurrent();
  // 已满时列出当前文件夹应用，选一个替换；取消时不做任何改动
  if (current.length >= 9) {
    showMenu(innerWidth / 2, innerHeight / 2, [
      ...current.map((old) => ({
        label: `替换「${old.name}」`, ico: 'add', fn: () => {
          detachFromOtherHome(app, 'folder');
          materializeFolder();
          folderList = pathsOf(folderCurrent()).map((p) => p === old.path ? app.path : p);
          window.desktop.setSetting('folderApps', folderList);
          rebuildDesktop();
          toast(`已用「${app.name}」替换「${old.name}」`);
        },
      })),
      { label: '取消', ico: 'close', fn: () => {} },
    ], { title: '常用文件夹已满（9 格）', desc: `选择要替换为「${app.name}」的应用`, organize: false });
    return;
  }
  detachFromOtherHome(app, 'folder');
  materializeFolder();
  folderList = pathsOf(folderCurrent()); // 隐藏重复项与卸载残留不占 9 格
  folderList.push(app.path);
  window.desktop.setSetting('folderApps', folderList);
  rebuildDesktop();
  toast(`已添加「${app.name}」到文件夹`);
}

// ---------- 图标矩阵卡 ----------
const FOLDERS = {
  video: { title: '影视', max: 4, backfill: false, match: ['PotPlayer', 'VLC', 'KMPlayer', 'IINA', 'mpv', 'MX Player', '爱奇艺', '腾讯视频', '芒果TV', '芒果', '优酷', '哔哩哔哩', 'bilibili', '央视影音', '夸克', '迅雷', '网易CC', 'Netflix', 'YouTube', 'Jellyfin', 'Emby', 'Plex', 'Infuse', 'Kodi'] },
  // 覆盖常见桌面/商店/网页封装的流媒体与本地播放器（findApp 为不区分大小写的名称子串匹配）
  music: { title: '音乐', max: 4, backfill: false, match: [
    '网易云', 'QQ音乐', '酷狗', '酷我', '咪咕音乐', '汽水音乐', '千千', '喜马拉雅',
    'Spotify', 'Apple Music', 'iTunes', 'YouTube Music', 'Tidal', 'Amazon Music', 'Deezer', 'SoundCloud',
    'MusicBee', 'foobar2000', 'AIMP', 'Winamp', 'Clementine', 'Strawberry', 'VLC', 'Media Player', 'Groove', 'Zune', 'Music',
  ] },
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
  // 宽卡与弹层的影视列表必须同源，否则删掉的应用会在弹层里“复活”
  const apps = key === 'video' ? videoList() : folderApps(key);
  if (!apps.length) return openDrawer(key === 'video' ? 'video' : false);
  markOpener();
  $('#folder-title').textContent = FOLDERS[key].title;
  const grid = $('#folder-grid');
  grid.innerHTML = '';
  for (const app of apps) {
    const b = document.createElement('button');
    b.className = 'folder-app';
    b.dataset.path = app.path;
    b.dataset.name = app.name;
    b.appendChild(makeTile(app));
    const s = document.createElement('span');
    s.textContent = app.name;
    b.appendChild(s);
    b.addEventListener('click', () => { launchApp(app); closeFolder(); });
    grid.appendChild(b);
  }
  $('#folder-pop').hidden = false;
  openPanelFocus('#folder-pop');
}
function closeFolder() {
  if ($('#folder-pop').hidden) return;
  $('#folder-pop').hidden = true;
  closePanelFocus();
}
$('#folder-pop').addEventListener('click', (e) => { if (e.target.id === 'folder-pop') closeFolder(); });

// ---------- 页模型：首页 + 拓展页 ----------
const BUILTIN = [{ id: 'home', name: '首页' }];
let extPages = [];
let pageIdx = 0;
let lastSavedPage = -1;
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
  let n = extPages.length + 1;
  while (extPages.some(p => p.name === '拓展 ' + n)) n++; // 删除中间页后避免重名
  extPages.push({ id: 'p' + Date.now(), name: '拓展 ' + n, apps: [] });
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
  savePageFocus(pageIdx); // 记住离开页的焦点，回来时恢复
  // 场景滑动方向：向前翻页从右侧入，向后翻页从左侧入
  const dir = i >= pageIdx ? 1 : -1;
  pageIdx = ((i % n) + n) % n;
  const scenes = $('#scenes');
  if (scenes) scenes.style.setProperty('--scene-dir', String(dir));
  const id = pageIdx < BUILTIN.length ? BUILTIN[pageIdx].id : 'ext';
  $$('.scene').forEach(s => s.classList.toggle('active', s.dataset.scene === id));
  if (id === 'ext') renderExt();
  renderDots();
  restorePageFocus(pageIdx);
  if (pageIdx !== lastSavedPage) { lastSavedPage = pageIdx; window.desktop.setSetting('lastPage', pageIdx); }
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
const HOME_NAMES = { wide: '影视宽卡', recent: '最近使用卡', music: '音乐卡', folder: '常用文件夹' };
function applyRemovedCards() {
  $$('.card, [data-home]').forEach(c => {
    const key = c.dataset.action || c.dataset.home;
    c.style.display = removedCards.includes(key) ? 'none' : '';
  });
}
$$('.card, [data-home]').forEach(card => {
  const openCardMenu = (e) => {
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
    const items = [];
    if (card.dataset.home === 'music') {
      const m = currentMusicApp();
      items.push(
        { label: m ? `打开 ${m.name}` : '打开 Windows 音乐库', ico: 'play', fn: openMusicHome },
        { label: '更换音乐应用…', ico: 'view_grid', fn: () => openDrawer('music') },
      );
      if (musicApps && musicApps.length) items.push({ label: '恢复自动匹配', ico: 'refresh', fn: clearMusicApp });
      items.push({ sep: true });
    }
    if (card.dataset.home === 'wide') {
      const first = videoList()[0];
      items.push(
        { label: first ? `打开 ${shortAppName(first.name)}` : '添加影视应用…', ico: 'play', fn: () => (first ? launchApp(first) : openDrawer('video')) },
        { label: '管理影视应用…', ico: 'add', fn: () => openDrawer('video') },
      );
      if (videoOrder && videoOrder.length) items.push({ label: '恢复自动匹配', ico: 'refresh', fn: clearVideoOrder });
      if (videoMedia && videoMedia.has && videoMedia.file) {
        items.push(videoTakeover
          ? { label: '交还外部播放器', ico: 'close', fn: () => exitVideoTakeover(true) }
          : { label: '在卡片内播放', ico: 'play', fn: () => enterVideoTakeover() });
      }
      items.push({ sep: true });
    }
    items.push({ label: '删除卡片', ico: 'delete', danger: true, fn: del });
    if (removedCards.length) items.push({ label: '恢复已删卡片', ico: 'refresh', fn: restoreAllCards });
    if (card.dataset.home === 'folder') items.push({ sep: true }, { label: '管理文件夹应用', ico: 'add', fn: () => openDrawer('folder') });
    showMenu(e.clientX, e.clientY, items);
  };
  bindLongPress(card, openCardMenu);
  // 音乐卡的播放/暂停/切歌按钮共用卡片长按菜单，同时获得遥控器短按激活语义
  if (card.dataset.home === 'music') {
    for (const sel of ['#music-play', '#music-prev', '#music-next']) {
      const btn = card.querySelector(sel);
      if (btn) bindLongPress(btn, openCardMenu);
    }
  }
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
// 只在鼠标移动时启动动画，停稳即停止 rAF，避免空闲时持续占用合成线程
(() => {
  const glow = $('#cursor-glow');
  if (!glow) return;
  let tx = innerWidth / 2, ty = innerHeight / 2, x = tx, y = ty, raf = 0;
  const apply = () => { glow.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`; };
  apply();
  const step = () => {
    raf = 0;
    const dx = tx - x, dy = ty - y;
    if (Math.abs(dx) <= 0.08 && Math.abs(dy) <= 0.08) { x = tx; y = ty; apply(); return; }
    x += dx * 0.22;
    y += dy * 0.22;
    apply();
    raf = requestAnimationFrame(step);
  };
  addEventListener('mousemove', (e) => {
    tx = e.clientX; ty = e.clientY;
    if (!raf && !document.body.classList.contains('no-glow')) raf = requestAnimationFrame(step);
  }, { passive: true });
})();

// ---------- 设置 ----------
function openSettings() {
  markOpener();
  $('#settings').hidden = false;
  openPanelFocus('#settings', '#set-pick-wall');
}
function closeSettings() {
  if ($('#settings').hidden) return;
  $('#settings').hidden = true;
  closePanelFocus();
}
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
$('#set-organize').addEventListener('click', () => { closeSettings(); enterOrganize(); });
function refreshThumb() {
  const d = getWallpaperCache(); // 与壁纸层共享缓存，不再重复走 IPC 传输整幅壁纸
  const thumb = $('#set-thumb');
  if (!d) {
    thumb.src = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 86 48"><rect width="86" height="48" fill="#241b36"/><circle cx="64" cy="14" r="7" fill="#f7e8cd"/><polygon points="0,40 20,26 40,38 60,24 86,36 86,48 0,48" fill="#372c52"/></svg>');
  } else if (d.isVideo) {
    thumb.src = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 86 48"><rect width="86" height="48" fill="#1a1b22"/><text x="43" y="30" font-size="18" text-anchor="middle" fill="#fff">🎬</text></svg>');
  } else {
    thumb.src = d.url; // matetv-wallpaper:// 流式 URL，与壁纸层同一来源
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
addEventListener('wallpaper-ready', refreshThumb); // 壁纸加载/更换后同步缩略图
window.desktop.onWallpaperChanged(() => notify('壁纸已更换', 'wall'));
$('#btn-search').addEventListener('click', () => openSearch());

// ---------- 控制中心 ----------
// 轨道已播放部分用 --p 表示，纯 CSS 渐变绘制，拖动时无需额外元素
function paintRange(el) { if (el) el.style.setProperty('--p', `${el.value}%`); }
function applyQuick(s) {
  $('#cc-wifi-sub').textContent = s.net.connected ? (s.net.ssid || '已连接') : (s.net.unknown ? '打开网络设置' : '未连接');
  $('#cc-wifi').classList.toggle('off', s.net.connected === false && !s.net.unknown);
  $('#cc-bt-sub').textContent = s.bt ? '已开启' : '关闭';
  $('#cc-bt').classList.toggle('off', !s.bt);
  if (s.volume != null && document.activeElement !== $('#cc-volume')) { $('#cc-volume').value = s.volume; $('#cc-vol-val').textContent = s.volume; }
  paintRange($('#cc-volume'));
  const briRow = $('#cc-brightness').closest('.cc-slider');
  if (s.brightness == null) briRow.style.display = 'none';
  else { briRow.style.display = ''; if (document.activeElement !== $('#cc-brightness')) $('#cc-brightness').value = s.brightness; }
  paintRange($('#cc-brightness'));
}
async function refreshQuick() {
  applyQuick(await window.desktop.getQuickState());
}
function openControl() {
  if (!$('#notif-pop').hidden) closeNotifs();
  markOpener();
  $('#control-pop').hidden = false;
  refreshQuick();
  openPanelFocus('#control-pop', '#cc-wifi');
}
function closeControl() {
  if ($('#control-pop').hidden) return;
  $('#control-pop').hidden = true;
  closePanelFocus();
}
$('#btn-control').addEventListener('click', () => { $('#control-pop').hidden ? openControl() : closeControl(); });
$('#control-close').addEventListener('click', closeControl);
$('#cc-wifi').addEventListener('click', () => launch('ms-settings:network-wifi', '网络'));
$('#cc-bt').addEventListener('click', () => launch('ms-settings:bluetooth', '蓝牙'));
$('#cc-eye').addEventListener('click', () => launch('ms-settings:nightlight', '夜间光'));
$('#cc-dark').addEventListener('click', () => launch('ms-settings:colors', '主题'));
// range 的 input 每帧都会触发；系统调用放到 change（松开）执行，
// 避免拖拽时高频触发系统调用造成卡顿
$('#cc-volume').addEventListener('input', (e) => { $('#cc-vol-val').textContent = e.target.value; paintRange(e.target); });
$('#cc-volume').addEventListener('change', (e) => window.desktop.setVolume(+e.target.value));
$('#cc-brightness').addEventListener('input', (e) => paintRange(e.target));
$('#cc-brightness').addEventListener('change', (e) => window.desktop.setBrightness(+e.target.value));
paintRange($('#cc-volume'));
paintRange($('#cc-brightness'));
$('#cc-app-settings').addEventListener('click', () => { closeControl(); openSettings(); });
$('#cc-win-settings').addEventListener('click', () => launch('ms-settings:', 'Windows 设置'));

// ---------- 通知中心 ----------
function notify(text, type) { window.desktop.pushNotification({ text, type: type || 'info' }); }
let notifBaseTs = 0; // 本次打开通知中心前的已读时间点：保持未读高亮不被“打开即已读”冲掉
async function renderNotifs() {
  const { list, readTs } = await window.desktop.getNotifications();
  const unread = list.filter(n => n.ts > readTs).length;
  const badge = $('#notif-badge');
  if (badge) { badge.hidden = unread === 0; badge.textContent = unread > 9 ? '9+' : unread; }
  // 面板未打开时只更新角标，不重建列表 DOM（每次启动应用都会推通知）
  if ($('#notif-pop').hidden) { notifBaseTs = 0; return; }
  const base = notifBaseTs || readTs;
  const box = $('#notif-list');
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = '<div class="notif-empty">暂无通知</div>';
  }
  const ICO = { launch: 'play', network: 'wlan_f', wall: 'folder', card: 'delete', page: 'add', info: 'more' };
  for (const n of list) {
    const d = document.createElement('div');
    d.className = 'notif-item' + (n.ts > base ? ' unread' : '');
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
}
async function openNotifs() {
  if (!$('#control-pop').hidden) closeControl();
  markOpener();
  const { readTs } = await window.desktop.getNotifications(); // 打开前的已读点作为高亮基准
  notifBaseTs = readTs || -1; // 从未标记已读时用 -1，保证首次打开也能看到未读高亮
  $('#notif-pop').hidden = false;
  renderNotifs();
  openPanelFocus('#notif-pop', '#notif-close');
  window.desktop.markNotificationsRead(); // 角标立即清零，但当前列表保留未读高亮
}
function closeNotifs() {
  if ($('#notif-pop').hidden) return;
  $('#notif-pop').hidden = true;
  notifBaseTs = 0;
  closePanelFocus();
}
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
  // Ctrl/⌘ + K：全局搜索（任何状态下都可唤起，再按一次关闭）
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if ($('#search-pop').hidden) { closeMenu(); openSearch(); } else closeSearch();
    return;
  }
  if (menuEl) { if (!handleMenuKey(e)) e.preventDefault(); return; }
  if (e.key === 'ContextMenu') {                // 菜单键：焦点元素 / 桌面空白
    e.preventDefault();
    const el = document.activeElement?.closest?.('[data-tv-menu]');
    if (el && el.__tvMenu) fireMenu(el, menuEvent(el));
    else showBlankMenu(innerWidth / 2, innerHeight / 2);
    return;
  }
  const ae = document.activeElement;
  const tag = ae?.tagName;
  // Esc 先于输入控件放行：抽屉搜索框里按 Esc 也应关闭弹层
  if (e.key === 'Escape') {
    if (organizing) { exitOrganize(); return; } // 返回键：完成整理
    const hadPanel = anyPanelOpen();
    closeDrawer(); closeFolder(); closeSettings(); closeControl(); closeNotifs(); closeSearch();
    // 返回键：无弹层时从拓展页回到首页（遥控器 Back 语义）
    if (!hadPanel && pageIdx > 0) switchPage(0);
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
  if (e.key === 'Home' && !anyPanelOpen() && tag !== 'INPUT' && tag !== 'TEXTAREA') {
    e.preventDefault(); switchPage(0); return;
  }
  // 方向键 = 遥控器空间导航（焦点引擎按几何位置就近移动）
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
    const type = (ae?.type || '').toLowerCase();
    const horiz = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
    // 这些控件保留原生按键：左右移动光标 / 下拉选值 / 滑杆调值
    if (tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (tag === 'INPUT' && type === 'range' && horiz) return;
    if (tag === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'submit'].includes(type) && horiz) return;
    if (moveFocus(e.key.slice(5).toLowerCase())) e.preventDefault();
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
  musicApps = cfg.musicApps || null;
  appsData = await loadApps();
  // 图标提取完成得很快时可能错过 icons-ready 广播：主动拉一次兜底
  const cachedIcons = await window.desktop.getIcons();
  if (cachedIcons && Object.keys(cachedIcons).length) icons = cachedIcons;
  const st = await window.desktop.getSettings();
  applySettings(st);
  populateSettings(st);
  buildDock(); buildDrawer(); buildFolders(); buildHome();
  renderNotifs();
  switchPage(Math.min(cfg.lastPage || 0, pages().length - 1));
})();
