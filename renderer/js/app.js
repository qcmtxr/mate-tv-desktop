// UI 组装与交互：首页+拓展页 / 光点指示 / 滑动切页 / Dock与文件夹自定义 / 使用历史
import { startClock, fetchWeather, loadApps, launch, loadWallpaper, getWallpaperCache } from './data.js';
import { HMOS_ICONS } from './hmos-icons.js';
import { moveFocus, markOpener, openPanelFocus, closePanelFocus, anyPanelOpen, savePageFocus, restorePageFocus, focusElement } from './focus.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const icon = (n) => HMOS_ICONS[n] || '';
// 官方图标注入（HarmonyOSIcons.sketch 提取）
function applyIcons() {
  const set = (sel, n) => { const el = $(sel); if (el) el.innerHTML = icon(n); };
  set('#btn-search', 'search');
  // WLAN 保留 HTML 里的线性图标，避免替换成实心图标后与其它状态图标不一致
  const ctl = $('#btn-control');
  if (ctl) ctl.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2.2"/><circle cx="8" cy="16" r="2.2"/></svg>';
  // 个人中心（Windows 账户）按钮：官方 ic_public_contacts 人形
  set('#avatar', 'contacts');
  set('#drawer-close', 'close');
  set('#settings-close', 'close');
  set('#control-close', 'close');
  $$('[data-ico]').forEach(el => { el.innerHTML = icon(el.dataset.ico); });
  const search = $('#drawer-search');
  if (search) {
    // 搜索图标跟弹层文字走：默认白（暗壁纸深色玻璃），body.wall-light 换墨色
    const uri = (color) => `url("data:image/svg+xml,${encodeURIComponent(icon('search').replace(/currentColor/g, color))}")`;
    document.documentElement.style.setProperty('--drawer-search-ico-light', uri('#ffffff'));
    document.documentElement.style.setProperty('--drawer-search-ico-dark', uri('#1c1d24'));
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
let menuOpenerHint;       // 右键入口显式指定的焦点归还目标（undefined = 未指定；null = 不归还）
let organizing = false;   // 整理模式（TV 编辑页面）
let press = null;         // 当前按压会话（指针 OK 键）
let dragSess = null;      // 拖拽会话
let clickGuard = null;    // 长按后抑制误触 click
let keyHold = null;       // 键盘确认键长按
let lastDragTs = 0;       // 拖拽结束后短暂屏蔽切页手势

const PANEL_SEL = '#ctx-menu, #mini-prompt, #drawer, #settings, #control-pop, #search-pop, #organize-bar, #toast';
function isBlankTarget(t) {
  if (!(t instanceof Element)) return false;
  if (t.closest(PANEL_SEL)) return false;
  return !t.closest('button, input, select, textarea, label, a, [data-tv-menu], [data-home], .ext-cell, .dock-item');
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

function closeMenu(restore = true) {
  if (menuEl) { menuEl.remove(); menuEl = null; }
  menuIdx = -1;
  // 焦点归还：遥控器关闭菜单后仍停在此前的图标上；鼠标点击别处关闭时不抢焦点
  if (restore && menuOpener && menuOpener.isConnected && menuOpener !== document.body) {
    try { menuOpener.focus({ preventScroll: true }); } catch { /* 忽略 */ }
  }
  menuOpener = null;
}
function menuItems() {
  return menuEl ? [...menuEl.querySelectorAll('.menu-item:not(:disabled)')] : [];
}
function showMenu(x, y, items, opts = {}) {
  closeMenu(false); // 切换/重开菜单时不把焦点闪回旧打开者
  if (!opts.keepPanels) { closeControl(); closeMenuOnlyOthers(); }
  const active = document.activeElement;
  menuOpener = opts.opener !== undefined ? opts.opener
    : menuOpenerHint !== undefined ? menuOpenerHint
    : (active && active !== document.body ? active : null);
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
  for (const it of items) {
    if (it.sep) { const s = document.createElement('div'); s.className = 'menu-sep'; m.appendChild(s); continue; }
    const b = document.createElement('button');
    b.className = 'menu-item' + (it.danger ? ' danger' : '');
    b.setAttribute('role', 'menuitem');
    b.disabled = !!it.disabled;
    b.innerHTML = `<span class="menu-ico">${it.svg || icon(it.ico || 'more')}</span><span></span>`;
    b.lastElementChild.textContent = it.label;
    b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); it.fn && it.fn(); });
    if (!it.disabled) b.addEventListener('pointerenter', () => {
      const enabled = menuItems();
      const i = enabled.indexOf(b);
      if (i < 0) return;
      menuIdx = i;
      // 悬停与键盘索引同步：仅悬停后按 Enter 也命中当前高亮项
      if (!opts.keepFocus) { try { b.focus({ preventScroll: true }); } catch { /* 忽略 */ } }
    });
    m.appendChild(b);
  }
  // 菜单挂在缩放舞台 #ui 内：字号/圆角/最大高度随舞台缩放，高分屏不再缩成半尺寸
  const s = stageScale();
  const vw = innerWidth / s, vh = innerHeight / s;
  m.style.maxHeight = Math.min(Math.round(vh * 0.7), 560) + 'px';
  ($('#ui') || document.body).appendChild(m);
  const r = m.getBoundingClientRect();
  const w = r.width / s, h = r.height / s;
  const sx = x / s, sy = y / s;
  const left = Math.min(Math.max(8, sx), Math.max(8, vw - w - 8));
  const top = Math.min(Math.max(8, sy), Math.max(8, vh - h - 8));
  m.style.left = left + 'px';
  m.style.top = top + 'px';
  // 弹出动画从点击点展开：水平对准光标，贴底翻转时原点改到底部
  m.style.transformOrigin = `${Math.min(Math.max(12, sx - left), Math.max(12, w - 12))}px ${top < sy ? 'bottom' : 'top'}`;
  menuEl = m;
  const enabled = menuItems();
  menuIdx = opts.safe ? Math.max(0, enabled.length - 1) : 0;
  // 编辑菜单 keepFocus：不抢输入框焦点，光标与选区保持可见
  if (!opts.keepFocus) enabled[menuIdx]?.focus({ preventScroll: true }); // 遥控器焦点默认落在首项（危险确认默认取消）
}
// 原生 confirm 的 TV 风格替代：列表式确认菜单（方向键上下 + 确认键 / Esc 返回）
function showConfirm(x, y, { title = '请确认', desc = '', ok = '确定', danger = false, fn }) {
  showMenu(x, y, [
    { label: ok, ico: danger ? 'delete' : 'allread', danger, fn },
    { label: '取消', ico: 'close', fn: () => {} },
  ], { title, desc, safe: true });
}
function closeMenuOnlyOthers() {
  if (!$('#search-pop').hidden) closeSearch();
  if (!$('#drawer').hidden) closeDrawer();
}
function handleMenuKey(e) {
  if (!menuEl) return false;
  const items = menuItems();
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
  // 进入整理态时丢弃进行中的切页手势：否则松手后还会翻页，场景也可能停在半路
  if (drag) {
    const s = drag.scene; drag = null;
    if (s) { s.classList.add('swipe-settle'); s.style.transform = ''; setTimeout(() => s.classList.remove('swipe-settle'), 460); }
  }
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
  homeLayout = cloneDefaultLayout();
  window.desktop.setSetting('homeLayout', homeLayout);
  window.desktop.setSetting('removedCards', []);
  applyTimeWeather(true);
  window.desktop.setSetting('showTimeWeather', true);
  buildHome();
  toast('已恢复默认首页布局与时间天气');
}
// 桌面空白菜单：只留四项高频入口；添加卡片 / Dock / 拓展屏分别由整理工具条、设置与页码栏「+」进入
function showBlankMenu(x, y) {
  const items = [
    { label: organizing ? '完成整理' : '整理桌面', ico: organizing ? 'allread' : 'more',
      fn: () => organizing ? exitOrganize() : enterOrganize() },
    { label: '更换壁纸…', ico: 'folder', fn: () => window.desktop.pickWallpaper() },
    { label: 'MateTV 设置', ico: 'settings', fn: () => openSettings() },
  ];
  if (!homeLayoutIsDefault() || !timeWeatherOn) items.push({ label: '恢复默认布局', ico: 'refresh', fn: restoreAllCards });
  items.push({ sep: true }, { label: '显示原桌面', ico: 'close', fn: () => window.desktop.showOriginalDesktop() });
  showMenu(x, y, items);
}

// ---------- 拖拽排序（iOS 式：浮起 ghost + 占位让位 + 跨区移动） ----------
// 各区域只暴露顺序读写，拖拽引擎不关心具体渲染与持久化细节
const SORT_ZONES = {
  dock: { max: 6, label: 'Dock 常用区',
    get() { return dockFreqApps().map(a => a.path); },
    set(a) { dockApps = a; saveDock(); } },
  folder: { max: 9, label: '常用文件夹',
    get() { return folderCurrent().map(a => a.path); },
    set(a) { folderList = a; window.desktop.setSetting('folderApps', a); } },
  video: { max: 9, label: '影视',
    get() { return videoList().map(a => a.path); },
    set(a) { videoOrder = a; window.desktop.setSetting('videoApps', a); } },
  ext: { label: '拓展屏',
    get() { return currentExt() ? currentExt().apps.slice() : null; },
    set(a) { const p = currentExt(); if (p) { p.apps = a; savePages(); } } },
};
function rebuildDesktop() { buildDock(); buildHome(); if (currentExt()) renderExt(); }
function stageScale() {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s')) || 1;
}
function startDrag(el, ev) {
  if (!el || !el.dataset.path || dragSess) return;
  const r = el.getBoundingClientRect();
  const s = stageScale();
  // 必须在把 ghost 挪到 body 之前取：挪走后 el 已不在 [data-sort-zone] 里，closest() 只会得到 null
  const srcZone = el.closest('[data-sort-zone]')?.dataset.sortZone || null;
  const prevStyle = el.getAttribute('style'); // 无图标的 Dock 项靠内联 background 兜底，不能直接清空
  const ph = document.createElement('div');
  ph.className = 'sort-placeholder';
  ph.style.width = (r.width / s) + 'px';   // 舞台内 CSS px 需反缩放
  ph.style.height = (r.height / s) + 'px';
  el.parentNode.insertBefore(ph, el);
  // ghost 提到 body（不受舞台 zoom 影响），并固化内部图标尺寸
  // 记录 .tile 原来的内联尺寸；离开 zoom 舞台期间会把像素尺寸写进 style，
  // 拖拽结束必须还原，否则回到缩放舞台后每次 ×--s 累积放大（图标越拖越大）
  const tileStyles = [...el.querySelectorAll('.tile')].map(t => {
    const tr = t.getBoundingClientRect();
    return { t, w: tr.width, h: tr.height, prevW: t.style.width, prevH: t.style.height };
  });
  document.body.appendChild(el);
  for (const x of tileStyles) { x.t.style.width = x.w + 'px'; x.t.style.height = x.h + 'px'; }
  el.classList.add('sort-dragging');
  Object.assign(el.style, {
    position: 'fixed', left: r.left + 'px', top: r.top + 'px',
    width: r.width + 'px', height: r.height + 'px', zIndex: '60', margin: '0',
  });
  dragSess = {
    el, ph, path: el.dataset.path,
    srcZone, prevStyle,
    ox: ev.clientX - r.left, oy: ev.clientY - r.top, hit: null, overPath: null, tileStyles,
  };
  document.body.classList.add('sorting');
  guardClick(el);
  moveDrag(ev);
}
function placePlaceholder(zone, x, y) {
  const d = dragSess; if (!d) return;
  const items = [...zone.children].filter(c => c.dataset.path && c !== d.el && c !== d.ph);
  if (!items.length) { d.overPath = null; if (d.ph.parentNode !== zone || d.ph !== zone.firstChild) zone.insertBefore(d.ph, zone.firstChild); return; }
  let best = null, bestDist = Infinity;
  for (const it of items) {
    const r = it.getBoundingClientRect();
    const dist = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
    if (dist < bestDist) { bestDist = dist; best = it; }
  }
  const r = best.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  d.overPath = best.dataset.path || null; // 目标已满时用于“换位”：与落点处这一项交换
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
  if (d.prevStyle) d.el.setAttribute('style', d.prevStyle); else d.el.removeAttribute('style');
  for (const x of d.tileStyles || []) { x.t.style.width = x.prevW; x.t.style.height = x.prevH; }
  const def = SORT_ZONES[zoneId];
  if (!def || def.readonly) {
    
    rebuildDesktop(); return;
  }
  const order = [...(zoneEl?.querySelectorAll(':scope > [data-path]') || [])].map(x => x.dataset.path);
  const desired = [...new Set(order)];
  const src = d.srcZone && d.srcZone !== zoneId ? SORT_ZONES[d.srcZone] : null;
  const srcList = src && !src.readonly ? src.get() : null;
  let displaced = null;
  if (def.max && desired.length > def.max) {
    // 跨区拖入已满的区域：不做生硬拒绝，改为与落点处那一项换位（两区数量不变）
    if (srcList && desired.length === def.max + 1) {
      const hover = d.overPath && d.overPath !== d.path && desired.includes(d.overPath) ? d.overPath : null;
      displaced = hover || [...desired].reverse().find(p => p !== d.path) || null;
    }
    if (displaced) desired.splice(desired.indexOf(displaced), 1);
    else { const zoneName = (zoneId === 'folder' || zoneId === 'video') ? zoneTitle(zoneId) : def.label; toast(`「${zoneName}」最多 ${def.max} 个`); rebuildDesktop(); return; }
  }
  if (srcList) {
    const next = srcList.filter(p => p !== d.path);
    if (displaced) {
      const at = srcList.indexOf(d.path);
      next.splice(at < 0 ? next.length : Math.min(at, next.length), 0, displaced);
    }
    src.set(next);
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

// 右键 = 菜单键：图标出自身菜单，空白出桌面菜单，输入框出编辑菜单；全局屏蔽 Chromium 原生菜单
const EDIT_ICONS = {
  cut: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6.5" cy="17.5" r="2.7"/><circle cx="17.5" cy="17.5" r="2.7"/><path d="M8.4 15.6L18 4M15.6 15.6L6 4"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 5.5v-.2a1.8 1.8 0 0 0-1.8-1.8H6A2 2 0 0 0 4 5.5v7.7a1.8 1.8 0 0 0 1.8 1.8h.2"/></svg>',
  paste: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 5V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1M9 11h6M9 15h4"/></svg>',
  selectAll: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="3.5" width="17" height="17" rx="3" stroke-dasharray="3.2 2.6"/><rect x="8" y="8" width="8" height="8" rx="1.6" fill="currentColor" stroke="none"/></svg>',
};
function isTextEditable(el) {
  if (!el || el.tagName === 'SELECT' || el.tagName === 'BUTTON') return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  return ['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes((el.type || 'text').toLowerCase());
}
function showEditMenu(x, y, field) {
  const writable = !field.disabled && !field.readOnly && !field.hasAttribute('readonly');
  let hasSel = false, hasContent = false;
  if (field.tagName === 'INPUT' || field.tagName === 'TEXTAREA') {
    try {
      hasSel = field.selectionEnd > field.selectionStart;
      hasContent = (field.value || '').length > 0;
    } catch { /* 部分 input 类型不支持 selection API */ }
  } else {
    hasSel = !!String(getSelection() || '').length;
    hasContent = (field.textContent || '').length > 0;
  }
  const act = (cmd) => () => {
    try { field.focus({ preventScroll: true }); } catch { /* 忽略 */ }
    window.desktop.editAction(cmd);
  };
  showMenu(x, y, [
    { label: '剪切', svg: EDIT_ICONS.cut, disabled: !writable || !hasSel, fn: act('cut') },
    { label: '复制', svg: EDIT_ICONS.copy, disabled: !hasSel, fn: act('copy') },
    { label: '粘贴', svg: EDIT_ICONS.paste, disabled: !writable, fn: act('paste') },
    { sep: true },
    { label: '全选', svg: EDIT_ICONS.selectAll, disabled: !hasContent, fn: act('selectAll') },
  ], { keepFocus: true, keepPanels: true, opener: field });
}
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const field = e.target.closest?.('input, textarea, [contenteditable]');
  if (field && isTextEditable(field)) {
    e.stopPropagation();
    showEditMenu(e.clientX, e.clientY, field);
    return;
  }
  const el = e.target.closest?.('[data-tv-menu]');
  // 右键目标就是本次菜单的焦点归还对象；空白右键不继承旧焦点，避免关闭后焦点乱跳
  menuOpenerHint = el || null;
  try {
    if (el && el.__tvMenu) { e.stopPropagation(); el.__tvMenu(e); return; } // 右键不产生 click，无需抑制
    if (isBlankTarget(e.target)) showBlankMenu(e.clientX, e.clientY);
  } finally {
    menuOpenerHint = undefined;
  }
});
// 舞台缩放/窗口尺寸变化后菜单定位会失效：直接收起，避免悬空在旧像素位置
addEventListener('resize', () => closeMenu(false));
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
    // 长按 / 横滑后的 click 可能落在按下节点的公共祖先上（浏览器按最近共同祖先派发），
    // 所以除了「同元素 / 后代」还要拦「祖先」，否则会误启动应用
    if (performance.now() < clickGuard.until && (e.target === clickGuard.el || clickGuard.el?.contains(e.target) || e.target?.contains?.(clickGuard.el))) {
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
  if (!e.target.closest('#ctx-menu')) closeMenu(false); // 点别处收起：不把焦点抢回旧菜单打开者
  if (!e.target.closest('#mini-prompt')) $('#mini-prompt').hidden = true;
});
// 编辑页面工具条：卡片 / 常驻 Dock / 壁纸 / 完成
$('#ob-cards').addEventListener('click', () => openDrawer(currentExt() ? 'page' : 'folder'));
$('#ob-dock').addEventListener('click', () => openDrawer('dock'));
$('#ob-wall').addEventListener('click', () => window.desktop.pickWallpaper());
$('#ob-done').addEventListener('click', () => exitOrganize());

// ---------- 壁纸与时钟 ----------
loadWallpaper($('#wallpaper'));
// 时钟每秒 tick，但只有分钟/日期真的变了才写 DOM（否则每秒 4 次同值写入 = 无谓重绘）
const clockText = {};
const setClockText = (sel, text) => {
  if (clockText[sel] === text) return;
  clockText[sel] = text;
  const el = $(sel);
  if (el) el.textContent = text;
};
startClock(({ hh, mm, date, week, lunar }) => {
  setClockText('#clock', `${hh}:${mm}`);
  setClockText('#ext-clock', `${hh}:${mm}`); // 拓展页右上角小玻璃时钟
  setClockText('#dl-date', `${date}${week}`);
  setClockText('#dl-lunar', lunar);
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

let weatherTimer = 0;
let timeWeatherOn = true; // 卡片可见性（applyTimeWeather 维护）：删除卡片后不再联网

// 天气自动刷新循环：卡片被删除（showTimeWeather=false）时卡片隐藏，IP 定位与天气请求
// 回来的数据无处展示，属于纯外网噪音——此时完全停手：不请求、不排下一轮。
function stopWeatherCycle() {
  if (weatherTimer) { clearTimeout(weatherTimer); weatherTimer = 0; }
}
function startWeatherCycle() {
  stopWeatherCycle();
  if (!timeWeatherOn) return; // 卡片已删除：不发起任何请求
  refreshWeather();
}
async function refreshWeather() {
  if (!timeWeatherOn) { stopWeatherCycle(); return; } // 卡片已删除：不发起任何请求
  let ok = false;
  try {
    const w = await fetchWeather();
    const wi = $('#dl-wicon'), wt = $('#dl-wtemp'), wd = $('#dl-wdesc');
    if (wi) wi.innerHTML = weatherIcon(w.code);
    if (wt) wt.textContent = `${w.temp}°`;
    if (wd) wd.textContent = [w.desc, w.city].filter(Boolean).join(' · ');
    ok = true;
  } catch (e) {
    console.warn('weather failed:', e);
  }
  stopWeatherCycle();
  if (!timeWeatherOn) return; // 期间被删除：不再排下一轮
  // 成功每 30 分钟刷新；三路定位/天气失败后 60 秒重试，不让一次断网锁死到下一轮
  weatherTimer = setTimeout(refreshWeather, ok ? 30 * 60 * 1000 : 60 * 1000);
}

// 时间天气胶囊：长按 / 右键可删除（持久化到 showTimeWeather；恢复全部找回）
function applyTimeWeather(on) {
  const next = on !== false;
  const changed = next !== timeWeatherOn;
  timeWeatherOn = next;
  const el = $('#hero');
  if (el) el.hidden = !timeWeatherOn;
  const mini = $('#ext-clock');
  if (mini) mini.hidden = !timeWeatherOn; // 小时间也跟随「删除时间天气」开关
  // 只有可见性翻转才动刷新循环，避免每次设置广播都重拉一次天气
  if (changed) { if (timeWeatherOn) startWeatherCycle(); else stopWeatherCycle(); }
}
function setTimeWeatherEnabled(on) {
  applyTimeWeather(on);
  window.desktop.setSetting('showTimeWeather', timeWeatherOn);
  toast(timeWeatherOn ? '已显示时间天气' : '已隐藏时间天气，可在设置「天气与位置」或「恢复首页布局」找回');
}
bindLongPress($('#hero'), (e) => showMenu(e.clientX, e.clientY, [
  { label: '刷新天气', ico: 'refresh', fn: refreshWeather },
  { sep: true },
  { label: '删除时间天气', ico: 'delete', danger: true, fn: () => setTimeWeatherEnabled(false) },
]));

// ---------- 应用图标 ----------
let icons = {};
let drawerDirty = false; // 图标到位时抽屉若未打开，标记待刷新，首次打开再重建（省一次全量 DOM 构建）
window.desktop.onIconsReady((map) => {
  icons = map;
  if ($('#drawer').hidden) drawerDirty = true; else buildDrawer();
  // 图标只影响图标本体：就地回填 <img>，不再整块重建 Dock 与首页
  // （整块重建会让几十个 <img> 全部重新发起请求，且丢失现有焦点节点）
  syncZoneIcons();
  renderMusicCard(); // 音乐卡封面 / 已绑定应用图标来自 icons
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
// 图标就绪后把已有节点里的图标就地换成 <img>：不重建按钮、不重挂监听、保留焦点
function syncZoneIcons() {
  const byPath = new Map(allApps().map(a => [a.path, a]));
  const roots = ['#dock-freq', '#dock-recent', '#ext-grid'].map(sel => $(sel)).concat([...document.querySelectorAll('#home-row .hf-grid')]);
  for (const root of roots) {
    if (!root) continue;
    for (const el of root.querySelectorAll('[data-path]')) {
      const app = byPath.get(el.dataset.path);
      const src = app && icons[app.path];
      if (!src) continue;
      const holder = el.querySelector('.tile') || el; // Dock 项直接填在按钮上，卡片/文件夹项填在 .tile 上
      const img = holder.querySelector('img');
      if (img) { if (img.getAttribute('src') !== src) img.src = src; }
      else fillIcon(holder, app);
    }
  }
}

// ---------- 数据 ----------
let appsData = { dock: [], rest: [] };
let usageList = [];          // 曾经用过的应用（持久历史，按最近排序）
let dockApps = null;         // null = 自动优先列表
const HOME_DEFAULT_LAYOUT = [
  { id: 'music', type: 'music', span: 2 },
  { id: 'video', type: 'folder', span: 1, title: '影视', zone: 'video', cols: 3 },
  { id: 'folder', type: 'folder', span: 1, title: '常用', zone: 'folder', cols: 3 },
];
let homeLayout = null;       // 首页 bento 布局（主进程校验后下发）：[{id,type,span,...}]
const cloneDefaultLayout = () => HOME_DEFAULT_LAYOUT.map(c => ({ ...c }));
const currentHomeLayout = () => (Array.isArray(homeLayout) && homeLayout.length ? homeLayout : HOME_DEFAULT_LAYOUT);
let folderList = null;       // null = 自动（历史+Dock+全部）
let videoOrder = null;       // null = 自动匹配影视应用；数组 = 整理模式保存的顺序
let musicApps = null;        // null = 自动匹配音乐应用；数组 = 用户指定（取第一个仍已安装的）
let media = { has: false };  // SMTC 当前媒体会话（主进程推送；has:false = 无播放态）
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
// 影视卡唯一数据源：自定义顺序优先，并排除已在 Dock 常驻区显示的应用
function videoList() {
  const used = new Set(pathsOf(dockFreqApps()));
  return uniqueApps(videoOrder || pathsOf(folderApps('video')), used, FOLDERS.video.max);
}
function addVideoApp(app) {
  materializeVideoOrder();
  if (videoList().some(a => a.path === app.path)) return toast(`已在「${zoneTitle('video')}」中`);
  const current = videoList();
  // 已满时列出当前视频应用，选一个替换；取消时不做任何改动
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
    ], { title: `${zoneTitle('video')}已满（${FOLDERS.video.max} 格）`, desc: `选择要替换为「${app.name}」的应用` });
    return;
  }
  detachFromOtherHome(app, 'video');
  materializeVideoOrder();
  videoOrder = pathsOf(videoList());
  videoOrder.push(app.path);
  window.desktop.setSetting('videoApps', videoOrder);
  rebuildDesktop();
  toast(`已添加「${app.name}」到${zoneTitle('video')}`);
}
function removeVideoApp(app) {
  materializeVideoOrder();
  videoOrder = pathsOf(videoList()).filter(p => p !== app.path);
  window.desktop.setSetting('videoApps', videoOrder);
  rebuildDesktop();
  toast(`已从「${zoneTitle('video')}」移除「${app.name}」`);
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
}
// 使用记录只影响历史 Dock 与自动模式下的首页文件夹
window.desktop.onUsageChanged(async () => {
  usageList = await window.desktop.getUsage();
  buildDockRecent();
  buildHome();
});

// ---------- 实机首页卡片 ----------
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
    { label: `添加到${zoneTitle('folder')}`, ico: 'add', fn: () => addFolderApp(app) },
  ]));
  bindLongPress(b, (e) => { e.stopPropagation(); menu(e); });
  return b;
}
const ICO_MUSIC_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 16L16 8M9.5 8H16v6.5"/></svg>';
const ICO_MUSIC_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const ICO_MUSIC_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z"/></svg>';
let musicTrackKey = '';
let musicTrackTimer = 0;
let musicIconBroken = '';
// ---------- 音乐卡歌词（0.1.7）：主进程联网匹配，渲染层只解析/同步，不直接访问网络 ----------
let lyricsEnabled = true;         // 设置面板「歌词匹配」，来自 getSettings().lyrics（默认开启）
let lyricsTrackKey = '';
let lyricsFillSig = '';
let lyricsSeq = 0;                // 曲目/开关变化时自增，丢弃过期请求回执
let lyricsState = { status: 'idle', mode: '', lines: [], duration: 0 }; // status: idle|loading|ready|none
let lyricsActiveIdx = -1;
let lyricsClock = null;           // { pos, at, playing }：暂停冻结，播放按经过时间外推
let lyricsTimer = 0;
let progressTimer = 0;            // 无时间轴会话（dur=0）的进度重绘定时器（500ms）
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
    clearTimeout(toggleTimer);
    // 通用播放器兼容：部分软件接受命令但不刷新 SMTC / 不支持切换，超时用主进程最新真实状态回滚，避免图标卡在乐观态
    toggleTimer = setTimeout(async () => {
      if (epoch !== mediaEpoch) return;
      try {
        const s = await window.desktop.getMediaState();
        if (epoch !== mediaEpoch || !s) return;
        media = s.has ? s : { has: false };
        renderMusicCard();
      } catch { /* 忽略：下一轮状态推送会纠正 */ }
    }, 1300);
  }
}
// 音乐卡是单例节点：缓存引用。卡片被删除时节点只是移出 DOM（仍可复用），
// 若每次都用 $('#home-music') 重新查询，节点移出后就永远取不回来，「恢复首页布局」会失效。
let musicCardEl = null;
function musicCard() {
  if (!musicCardEl) musicCardEl = $('#home-music');
  return musicCardEl;
}
// 音乐卡唯一渲染入口（宽卡 v5，无遮罩）：只做节点内容与状态类增量更新；进度另有 updateMusicProgress() 轻量路径
function renderMusicCard() {
  const card = musicCard();
  // 卡片已从布局移除（用户删除了音乐卡）：跳过渲染，避免对已脱离 DOM 的节点取属性抛错
  if (!card || !card.isConnected) return;
  const musicApp = currentMusicApp();
  const active = mediaActive();
  const playing = active && media.status === 'playing';
  const paused = active && media.status === 'paused';
  const coverImg = $('#music-cover');
  const neutral = $('#music-neutral');
  const record = $('#music-record');
  const appIco = $('#music-app-icon');
  const appNote = $('#music-record-note');
  const hasCover = !!(active && media.thumb);
  const iconSrc = (musicApp && musicIconBroken !== musicApp.path) ? (icons[musicApp.path] || '') : '';

  // 曲目键变化（切歌 / 进出播放态）：重置歌词视图并丢弃旧请求回执
  const lyrKey = active ? lyricsTrackKeyOf() : '';
  if (lyrKey !== lyricsTrackKey) {
    lyricsTrackKey = lyrKey;
    lyricsSeq++;
    lyricsState = { status: 'idle', mode: '', lines: [], duration: 0 };
    lyricsActiveIdx = -1;
    lyricsFillSig = '';
    stopLyricsTimer();
    lyricsClock = null;
  }

  card.classList.toggle('is-active', active);
  card.classList.toggle('is-playing', playing);
  card.classList.toggle('is-paused', paused);
  card.classList.toggle('has-cover', hasCover);

  // 播放态：有封面 → 左侧清晰圆角封面；无封面 → 中性渐变封面（绝不借用无关应用图标）
  // 清透玻璃单卡：不做整卡模糊背景 / 深色 scrim / 底部渐变
  if (hasCover && coverImg.dataset.src !== media.thumb) {
    coverImg.dataset.src = media.thumb;
    coverImg.src = media.thumb;
  }
  coverImg.hidden = !hasCover;
  neutral.hidden = !active || hasCover;
  record.hidden = active;
  // launcher：已绑定/自动匹配到应用图标 → 唱片中心应用图标；无图标或未绑定 → 中性音符唱片
  if (!active) {
    if (iconSrc) {
      if (appIco.dataset.src !== iconSrc) {
        appIco.dataset.src = iconSrc;
        appIco.src = iconSrc;
      }
      appIco.hidden = false;
      appNote.hidden = true;
    } else {
      appIco.hidden = true;
      appNote.hidden = false;
    }
  }

  // 歌词常驻：仅播放态且确有歌词时显示（不再需要切换按钮，更不再隐藏封面）
  const lyrReady = !!(active && lyricsEnabled && lyricsState.status === 'ready' && lyricsState.lines.length);
  card.classList.toggle('has-lyrics', lyrReady);

  const name = active ? (media.title || '正在播放') : (musicApp ? musicApp.name : '音乐库');
  const sub = active
    ? ([media.artist, media.album].filter(Boolean).join(' · ') || '正在播放')
    : (musicApp ? '点击打开音乐应用' : '浏览本地音乐');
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
  // 播放态的状态改由封面右上角的状态点表达：隐藏文字胶囊但保留 textContent（读屏/冒烟读取），
  // 也隐藏整行 .mc-top，避免空胶囊占 22px 高；只有 launcher 未绑定态需要这枚小提示。
  tag.hidden = active || !!musicApp;
  if (tag.parentElement) tag.parentElement.hidden = tag.hidden;

  const nameEl = $('#music-name'), subEl = $('#music-sub');
  nameEl.textContent = name;
  subEl.textContent = sub;
  nameEl.title = name;
  subEl.title = sub;

  const playBtn = $('#music-play');
  const mode = active ? (media.status === 'playing' ? 'pause' : 'play') : 'open';
  const openLabel = musicApp ? '打开应用' : '打开音乐库';
  const htmlKey = mode + '|' + (mode === 'open' ? openLabel : '');
  if (playBtn.dataset.htmlKey !== htmlKey) {
    playBtn.dataset.htmlKey = htmlKey;
    playBtn.innerHTML = mode === 'open'
      ? `${ICO_MUSIC_OPEN}<span class="mc-play-label">${openLabel}</span>`
      : (mode === 'pause' ? ICO_MUSIC_PAUSE : ICO_MUSIC_PLAY);
  }
  playBtn.dataset.mode = mode;
  const playTitle = mode === 'pause' ? '暂停' : mode === 'play' ? '播放' : (musicApp ? `打开 ${musicApp.name}` : '打开 Windows 音乐库');
  playBtn.title = playTitle;
  playBtn.setAttribute('aria-label', playTitle);
  playBtn.disabled = active && media.canPlayPause === false;

  const prevBtn = $('#music-prev'), nextBtn = $('#music-next');
  if (prevBtn) prevBtn.hidden = !(active && media.canPrev);
  if (nextBtn) nextBtn.hidden = !(active && media.canNext);

  // 进度区：仅播放态显示；render 时全量对齐一次，之后由 onMediaProgress 增量刷宽度/时间
  $('#music-progress').hidden = !active;
  if (active) updateMusicProgress();
  syncProgressTimer();

  // 歌词块显隐与内容（增量更新，不重建节点）；显示时同步时钟推进高亮
  const lyrView = $('#music-lyrics-view');
  if (lyrView) lyrView.hidden = !lyrReady;
  if (lyrReady) fillLyricsView();
  syncLyricsClock();

  // 仅播放时懒加载：还没有结果（idle）才请求，loading/ready/none 均不重复请求
  if (active && lyricsState.status === 'idle') maybeRequestLyrics();

  // 切歌淡入：仅曲目/封面/绑定变化时触发，暂停/恢复与进度 tick 不重挂
  const trackKey = active
    ? ['play', media.title || '', media.artist || '', media.album || '', media.app || '', hasCover ? 'c' : 'n'].join('\u001f')
    : ['launcher', musicApp ? musicApp.path : ''].join('\u001f');
  if (trackKey !== musicTrackKey) {
    musicTrackKey = trackKey;
    restartMusicTrackIn();
  }

  const aria = active
    ? `音乐 · ${statusText}：${name}${media.artist ? ' - ' + media.artist : ''}`
    : (musicApp ? `音乐 · ${musicApp.name}` : '音乐 · 未绑定');
  if (card.getAttribute('aria-label') !== aria) card.setAttribute('aria-label', aria);
}
// m:ss；未知/直播时长按 0 处理（不显示 NaN/负值）
function formatMediaTime(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}
// 进度专用增量更新：只改进度条宽度、时间文本与 aria 值，不重建整卡、不碰封面
// 有 SMTC 时间轴：用主进程推送的 pos/dur；无时间轴（dur=0，如网易云音乐）：
// 位置由本地时钟 lyricsClock 推算，总时长借用歌词匹配返回的曲目时长；都没有则只显示已播时间 + 不确定进度条
function updateMusicProgress() {
  const fill = $('#music-progress-fill'), timeEl = $('#music-time'), durEl = $('#music-duration'), bar = $('#music-bar'), wrap = $('#music-progress');
  if (!fill || !timeEl || !bar) return;
  const realDur = Math.max(0, Number(media.dur) || 0);
  const estDur = realDur <= 0 && lyricsState.status === 'ready' ? Math.max(0, Number(lyricsState.duration) || 0) : 0;
  const dur = realDur > 0 ? realDur : estDur;
  const rawPos = realDur > 0 ? Math.max(0, Number(media.pos) || 0) : Math.max(0, lyricsPosition());
  const pos = dur > 0 ? Math.min(rawPos, dur) : rawPos;
  const pct = dur > 0 ? Math.max(0, Math.min(100, (pos / dur) * 100)) : 0;
  const width = pct.toFixed(2) + '%';
  if (fill.style.width !== width) fill.style.width = width;
  const elapsed = formatMediaTime(pos);
  const durText = dur > 0 ? formatMediaTime(dur) : '';
  const text = dur > 0 ? `${elapsed} / ${durText}` : elapsed;
  if (timeEl.textContent !== elapsed) timeEl.textContent = elapsed;
  if (durEl && durEl.textContent !== durText) durEl.textContent = durText;
  if (wrap) wrap.classList.toggle('is-indeterminate', dur <= 0);
  const now = String(Math.round(pct));
  if (bar.getAttribute('aria-valuenow') !== now) bar.setAttribute('aria-valuenow', now);
  if (bar.getAttribute('aria-valuetext') !== text) bar.setAttribute('aria-valuetext', text);
}
// 无时间轴会话不会收到主进程 progress 推送：播放态每 500ms 用本地时钟刷新一次进度显示（只改宽度/文本）
function syncProgressTimer() {
  const need = !!(mediaActive() && media.status === 'playing' && !(Number(media.dur) > 0));
  if (!need) {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = 0; }
    return;
  }
  if (progressTimer) return;
  progressTimer = setInterval(() => {
    if (!mediaActive() || media.status !== 'playing' || Number(media.dur) > 0) { syncProgressTimer(); return; }
    updateMusicProgress();
  }, 500);
}
function restartMusicTrackIn() {
  const els = [...document.querySelectorAll('#music-art, .mc-meta')];
  for (const el of els) {
    el.classList.remove('track-in');
    void el.offsetWidth; // 强制回流以重启动画
    el.classList.add('track-in');
  }
  // 动画结束后摘掉 track-in：窗口被遮挡/动画被节流时也不会让标题与封面卡在 opacity:0
  clearTimeout(musicTrackTimer);
  musicTrackTimer = setTimeout(() => { for (const el of els) el.classList.remove('track-in'); }, 460);
}
// ---------- 歌词：LRC 解析、进度同步与懒加载（详见 main/lyrics.js 提供数据） ----------
function lyricsTrackKeyOf() {
  if (!mediaActive() || !media.title) return '';
  return [media.title, media.artist || '', media.album || '', Math.round((Number(media.dur) || 0) / 1000)].join('\u001f');
}
// 制作信息行（作词/作曲/编曲/混音…）不作为歌词展示：网易云等 LRC 常把 credits 带时间戳放在开头
const LYRIC_CREDIT_RE = /^(词|曲|作词|作曲|编曲|混音|混音师|制作人|制作|出品|出品方|监制|和声|和声编写|人声编辑|录音|录音师|录音室|母带|母带工程师|吉他|贝斯|鼓|架子鼓|弦乐|键盘|钢琴|封面|发行|企划|统筹|母带处理|Produced\s*by|Written\s*by|Composed\s*by|Arranged\s*by|Mixed\s*by|Mastered\s*by|Lyrics\s*by|Lyricist|Composer|Arranger|Vocals|Backing\s*Vocals|OP|SP)[^:：]{0,24}[:：]/i;
// 解析 [mm:ss.xx] / [mm:ss:xx] / [mm:ss]（一行可带多个时间标签；忽略 [ar:..] 等元信息行）
function parseLrc(synced) {
  const out = [];
  if (typeof synced !== 'string' || !synced) return out;
  for (const raw of synced.split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if (!tags.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (!text || LYRIC_CREDIT_RE.test(text)) continue;
    for (const m of tags) {
      const frac = m[3] ? Number(('0.' + m[3]).slice(0, 6)) : 0;
      out.push({ t: Math.round((Number(m[1]) * 60 + Number(m[2]) + frac) * 1000), text });
    }
  }
  out.sort((x, y) => x.t - y.t);
  return out.filter((l, i) => i === 0 || l.t !== out[i - 1].t || l.text !== out[i - 1].text).slice(0, 400);
}
function parsePlain(plain) {
  if (typeof plain !== 'string') return [];
  return plain.split(/\r?\n/).map(x => x.trim()).filter((x) => x && !LYRIC_CREDIT_RE.test(x)).slice(0, 24);
}
function lyricsNodeList() { return [...document.querySelectorAll('#music-lyrics .mc-lyric-line')]; }
function lyricsDisplayed() {
  return !!(mediaActive() && lyricsEnabled && lyricsState.status === 'ready' && lyricsState.lines.length);
}
function stopLyricsTimer() { if (lyricsTimer) { clearInterval(lyricsTimer); lyricsTimer = 0; } }
function startLyricsTimer() {
  stopLyricsTimer();
  if (!lyricsDisplayed() || lyricsState.mode !== 'synced') return;
  if (!mediaActive() || media.status !== 'playing') return;
  lyricsTimer = setInterval(syncLyricLine, 250);
}
// 播放位置：以最近一次 ≤1Hz progress tick 为基准，按经过时间外推；暂停冻结
function lyricsPosition() {
  const dur = Math.max(0, Number(media.dur) || 0);
  let p = lyricsClock
    ? (lyricsClock.playing ? lyricsClock.pos + (performance.now() - lyricsClock.at) : lyricsClock.pos)
    : Math.max(0, Number(media.pos) || 0);
  p = Math.max(0, p);
  return dur > 0 ? Math.min(p, dur) : p;
}
function syncLyricsClock() {
  if (!mediaActive()) { lyricsClock = null; stopLyricsTimer(); return; }
  if (media.status === 'playing') {
    if (!lyricsClock) lyricsClock = { pos: Math.max(0, Number(media.pos) || 0), at: performance.now(), playing: true };
    else if (!lyricsClock.playing) { lyricsClock.playing = true; lyricsClock.at = performance.now(); } // 恢复：从冻结点继续，下一拍 progress 校正
    startLyricsTimer();
  } else {
    if (lyricsClock && lyricsClock.playing) { lyricsClock.pos = lyricsPosition(); lyricsClock.at = performance.now(); }
    if (!lyricsClock) lyricsClock = { pos: Math.max(0, Number(media.pos) || 0), at: performance.now(), playing: false };
    lyricsClock.playing = false;
    stopLyricsTimer();
  }
}
// 每次 progress tick（≤1Hz）校正歌词时钟；暂停态不推进
function noteLyricsProgress() {
  if (!mediaActive()) return;
  const pos = Math.max(0, Number(media.pos) || 0);
  const dur = Math.max(0, Number(media.dur) || 0);
  lyricsClock = { pos: dur > 0 ? Math.min(pos, dur) : pos, at: performance.now(), playing: media.status === 'playing' };
  syncLyricLine();
}
function lyricIndexAt(lines, pos) {
  let lo = 0, hi = lines.length - 1, ans = 0; // 第一句前先停在首句，避免空白
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
// 同步歌词只改 5 个固定行里的 上一行/当前行/下一行 文本与类名（.is-prev 由 CSS 隐藏，只显示当前行+下一行）
function updateSyncedLines(pos) {
  const lines = lyricsState.lines;
  if (!lines.length) return;
  const idx = lyricIndexAt(lines, pos);
  if (idx === lyricsActiveIdx) return;
  lyricsActiveIdx = idx;
  const nodes = lyricsNodeList();
  if (nodes.length !== 5) return;
  for (const [slot, item] of [[1, lines[idx - 1]], [2, lines[idx]], [3, lines[idx + 1]]]) {
    const n = nodes[slot];
    const text = item ? item.text : '';
    if (n.textContent !== text) n.textContent = text;
    n.classList.toggle('is-empty', !text);
    n.classList.toggle('is-cur', slot === 2);
    n.classList.toggle('is-prev', slot === 1);
    n.classList.toggle('is-next', slot === 3);
  }
  const cur = nodes[2];
  cur.classList.remove('lyric-in');
  void cur.offsetWidth; // 强制回流以重启动画
  cur.classList.add('lyric-in');
}
// 歌词视图填充：同步歌词用 3 行（上/当前/下），无时间轴歌词静态显示最多 5 行
function fillLyricsView() {
  const wrap = $('#music-lyrics'), nodes = lyricsNodeList();
  if (!wrap || nodes.length !== 5) return;
  const mode = lyricsState.mode;
  const sig = [lyricsTrackKey, mode, lyricsState.lines.length, lyricsState.lines[0] ? lyricsState.lines[0].text : ''].join('|');
  if (sig === lyricsFillSig && wrap.dataset.mode === mode) {
    if (mode === 'synced') updateSyncedLines(lyricsPosition());
    return;
  }
  lyricsFillSig = sig;
  wrap.dataset.mode = mode;
  wrap.classList.toggle('is-synced', mode === 'synced');
  wrap.classList.toggle('is-plain', mode === 'plain');
  for (const n of nodes) n.classList.remove('is-unused', 'is-cur', 'is-prev', 'is-next', 'is-mid', 'is-empty', 'lyric-in');
  lyricsActiveIdx = -1;
  if (mode === 'synced') {
    nodes[0].classList.add('is-unused'); nodes[4].classList.add('is-unused');
    nodes[0].textContent = ''; nodes[4].textContent = '';
    updateSyncedLines(lyricsPosition());
  } else {
    // 无时间轴歌词：取中间段，同样只显示 当前行 + 下一行（is-prev 由 CSS 隐藏）
    nodes[0].classList.add('is-unused'); nodes[4].classList.add('is-unused');
    nodes[0].textContent = ''; nodes[4].textContent = '';
    const mid = Math.floor(lyricsState.lines.length / 2);
    for (const [slot, idx] of [[1, mid - 1], [2, mid], [3, mid + 1]]) {
      const n = nodes[slot], t = lyricsState.lines[idx] || '';
      if (n.textContent !== t) n.textContent = t;
      n.classList.toggle('is-empty', !t);
      n.classList.toggle('is-prev', slot === 1);
      n.classList.toggle('is-mid', slot === 2);
      n.classList.toggle('is-next', slot === 3);
    }
  }
}
function syncLyricLine() {
  if (!lyricsDisplayed() || lyricsState.mode !== 'synced') return;
  updateSyncedLines(lyricsPosition());
}
// 仅播放态懒加载：每个曲目最多请求一次；失败/无结果静默（切换按钮隐藏）
function maybeRequestLyrics() {
  if (!lyricsEnabled) return;
  if (!mediaActive() || media.status !== 'playing') return;
  if (lyricsState.status === 'loading' || lyricsState.status === 'ready') return;
  const key = lyricsTrackKeyOf();
  if (!key || !media.title || !media.artist) { lyricsState = { status: 'none', mode: '', lines: [], duration: 0 }; return; }
  const seq = ++lyricsSeq;
  lyricsState = { status: 'loading', mode: '', lines: [], duration: 0 };
  window.desktop.getLyrics({
    title: media.title, artist: media.artist || '', album: media.album || '', duration: Number(media.dur) || 0,
  }).then((res) => {
    if (seq !== lyricsSeq || key !== lyricsTrackKey) return;
    const synced = parseLrc(res && res.synced);
    const plain = parsePlain(res && res.plain);
    const matchDur = Math.max(0, Number(res && res.duration) || 0);
    if (synced.length) lyricsState = { status: 'ready', mode: 'synced', lines: synced, duration: matchDur };
    else if (plain.length) lyricsState = { status: 'ready', mode: 'plain', lines: plain, duration: matchDur };
    else lyricsState = { status: 'none', mode: '', lines: [], duration: 0 };
    lyricsFillSig = '';
    lyricsActiveIdx = -1;
    renderMusicCard();
  }).catch(() => {
    if (seq !== lyricsSeq || key !== lyricsTrackKey) return;
    lyricsState = { status: 'none', mode: '', lines: [], duration: 0 };
    renderMusicCard();
  });
}
function setLyricsEnabled(on) {
  const next = on !== false;
  if (next === lyricsEnabled) return;
  lyricsEnabled = next;
  if (!next) {
    stopLyricsTimer();
  } else if (mediaActive() && (lyricsState.status === 'idle' || lyricsState.status === 'none')) {
    lyricsState = { status: 'idle', mode: '', lines: [], duration: 0 };
    maybeRequestLyrics();
  }
  renderMusicCard();
}

// 区域级增量渲染：已有 [data-path] 节点按路径复用，只创建新增项、移除消失项、调整顺序。
// Dock 与首页在每次打开应用（使用记录变化）、图标就绪时都会刷新，整块 innerHTML='' 重建
// 会把几十个按钮与 <img> 全部丢弃重造；这里保持节点身份不变，只改真正变化的部分。
function syncZone(zone, items, create, update) {
  if (!zone) return;
  const stale = new Map();
  for (const el of zone.children) if (el.dataset.path) stale.set(el.dataset.path, el);
  let prev = null;
  for (const item of items) {
    let el = stale.get(item.path);
    if (el) stale.delete(item.path);
    else el = create(item);
    if (update) update(el, item);
    const ref = prev ? prev.nextSibling : zone.firstChild;
    if (el !== ref) zone.insertBefore(el, ref);
    prev = el;
  }
  for (const el of stale.values()) el.remove();
}
// 文件夹卡通用构建：影视（zone=video）与常用（zone=folder）统一 3×3 图标网格
function folderCardTitle(el) {
  const desc = currentHomeLayout().find(c => c.id === el.dataset.cardId);
  if (desc && desc.title) return desc.title;
  return (desc ? desc.zone : el.dataset.zone) === 'video' ? '影视' : '常用';
}
// zone 维度标题：菜单 / toast / 抽屉标题统一走这里，重命名后不再冒出旧名称
function zoneTitle(zone) {
  const desc = currentHomeLayout().find(c => c.type === 'folder' && c.zone === zone);
  return (desc && desc.title) || (zone === 'video' ? '影视' : '常用');
}
function buildFolderCard(el) {
  const desc = currentHomeLayout().find(c => c.id === el.dataset.cardId) || {
    id: el.dataset.cardId, zone: el.dataset.zone, cols: Number(el.dataset.cols) || 3,
  };
  const zone = desc.zone === 'video' ? 'video' : 'folder';
  const cols = 3;
  const max = 9;
  const title = desc.title || (zone === 'video' ? '影视' : '常用');
  const list = zone === 'video' ? videoList() : folderCurrent();
  const grid = el.querySelector('.hf-grid');
  if (!grid) return;
  // 模板不能再写死 folder：影视卡的拖拽区域必须报自己的 zone，跨卡移动才写对配置
  grid.dataset.sortZone = zone;
  el.dataset.cols = String(cols);
  el.setAttribute('aria-label', title);
  el.title = `${title}（长按 / 右键打开菜单）`;
  syncZone(grid, list, (app) => {
    const b = document.createElement('button');
    b.className = 'mini-btn';
    b.dataset.path = app.path;
    b.title = app.name + '（长按 / 右键打开菜单）';
    b.setAttribute('aria-label', app.name);
    b.appendChild(makeTile(app));
    b.addEventListener('click', (e) => { e.stopPropagation(); launchApp(app); });
    bindLongPress(b, (e) => {
      e.stopPropagation();
      if (zone === 'video') {
        showMenu(e.clientX, e.clientY, [
          { label: '打开', ico: 'play', fn: () => launchApp(app) },
          { label: `从「${title}」移除`, ico: 'delete', danger: true, fn: () => removeVideoApp(app) },
        ]);
        return;
      }
      showMenu(e.clientX, e.clientY, [
        { label: '打开', ico: 'play', fn: () => launchApp(app) },
        { label: `添加应用到「${title}」`, ico: 'add', fn: () => openDrawer('folder') },
        { label: `从「${title}」移除`, ico: 'delete', danger: true, fn: () => {
          materializeFolder();
          folderList = folderList.filter(p => p !== app.path);
          window.desktop.setSetting('folderApps', folderList);
          rebuildDesktop();
          toast(`已从「${title}」移除「${app.name}」`);
        } },
      ]);
    });
    return b;
  });
  // 空态 / 未满时的添加入口
  const empty = grid.querySelector('.wide-empty');
  const add = grid.querySelector('.folder-add');
  if (!list.length) {
    if (add) add.remove();
    if (!empty) {
      const box = document.createElement('div');
      box.className = 'wide-empty';
      const a = document.createElement('button');
      a.className = 'wide-empty-ico mini-btn';
      a.title = `添加应用到「${title}」`;
      a.setAttribute('aria-label', a.title);
      a.innerHTML = icon('add');
      a.addEventListener('click', (e) => { e.stopPropagation(); openDrawer(zone); });
      box.appendChild(a);
      const t = document.createElement('span');
      t.textContent = '添加应用';
      box.appendChild(t);
      grid.appendChild(box);
    }
    return;
  }
  if (empty) empty.remove();
  if (list.length < max) {
    if (!add) {
      const a = document.createElement('button');
      a.className = 'mini-btn folder-add';
      a.title = `添加应用到「${title}」`;
      a.innerHTML = icon('add');
      a.addEventListener('click', (e) => { e.stopPropagation(); openDrawer(zone); });
      grid.appendChild(a);
    } else if (grid.lastElementChild !== add) {
      grid.appendChild(add);
    }
  } else if (add) add.remove();
}
// 按 homeLayout 装配首页 DOM 顺序与栅格列数；复用音乐卡常驻节点，文件夹卡按 id 复用
function buildHomeLayoutDom() {
  const row = $('#home-row');
  if (!row) return [];
  const layout = currentHomeLayout();
  const music = musicCard(); // 单例节点：即使当前不在 DOM 中也能按布局重新挂回
  const tpl = $('#tpl-card-folder');
  const existing = new Map([...row.querySelectorAll('.home-folder')].map(el => [el.dataset.cardId, el]));
  const keep = new Set();
  const frag = [];
  let spanSum = 0;
  for (const desc of layout) {
    if (!desc || typeof desc !== 'object') continue;
    if (desc.type === 'music') {
      keep.add('music');
      if (music) { music.dataset.cardType = 'music'; bindHomeCardMenu(music); frag.push(music); }
      spanSum += 2;
      continue;
    }
    if (desc.type !== 'folder') continue;
    keep.add(desc.id);
    let el = existing.get(desc.id);
    if (!el && tpl && tpl.content && tpl.content.firstElementChild) {
      el = tpl.content.firstElementChild.cloneNode(true);
      el.dataset.cardId = desc.id;
      el.dataset.cardType = 'folder';
    }
    if (!el) continue;
    el.id = 'home-' + desc.id;
    el.dataset.zone = desc.zone === 'video' ? 'video' : 'folder';
    el.dataset.cardType = 'folder';
    el.dataset.cols = '3';
    el.setAttribute('aria-label', desc.title || '文件夹');
    el.title = (desc.title || '文件夹') + '（长按 / 右键打开菜单）';
    bindHomeCardMenu(el);
    frag.push(el);
    spanSum += 1;
  }
  for (const [id, el] of existing) if (!keep.has(id)) el.remove();
  frag.forEach((el, i) => {
    const cur = row.children[i];
    if (cur !== el) row.insertBefore(el, cur || null);
  });
  while (row.children.length > frag.length) row.lastElementChild.remove();
  row.style.gridTemplateColumns = `repeat(${Math.max(1, spanSum)}, 272px)`;
  return frag;
}
function buildHome() {
  const cards = buildHomeLayoutDom();
  for (const card of cards) if (card.dataset.cardType === 'folder') buildFolderCard(card);
  renderMusicCard(); // 音乐卡：launcher / SMTC 播放态由 renderMusicCard 增量渲染
}
// 文件夹卡空白处（含标题栏 / 网格空隙）点击 → 打开该区域的管理抽屉
$('#home-row').addEventListener('click', (e) => {
  if (organizing) return;
  const card = e.target.closest('.home-folder');
  if (!card || e.target.closest('button')) return;
  openDrawer(card.dataset.zone === 'video' ? 'video' : 'folder');
});
function openMusicHome() {
  const app = currentMusicApp();
  if (app) launchApp(app); else window.desktop.openMusic();
}
$('#home-music').addEventListener('click', (e) => {
  if (!e.target.closest('.mc-btn')) openMusicHome();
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
// 封面加载失败（损坏 data URL 等）：丢弃该封面，播放态回到中性渐变封面，不显示破图
$('#music-cover').addEventListener('error', () => {
  const img = $('#music-cover');
  if (media && media.thumb && img.dataset.src === media.thumb) {
    media = { ...media, thumb: '' };
    renderMusicCard();
  }
});
// 音乐应用图标加载失败：launcher 唱片中心回退中性音符
$('#music-app-icon').addEventListener('error', () => {
  const app = currentMusicApp(), img = $('#music-app-icon');
  if (app && img.dataset.src === (icons[app.path] || '')) {
    musicIconBroken = app.path;
    renderMusicCard();
  }
});
// SMTC 状态由主进程推送：播放态切换成歌曲信息 + 封面 + 播放/暂停/切歌，空态回落到 launcher 态
window.desktop.onMediaState((s) => {
  mediaEpoch++;
  clearTimeout(toggleTimer);
  media = (s && s.has) ? s : { has: false };
  renderMusicCard();
});
// 进度单独轻量推送：只更新宽度/时间文本，不重建卡片、不重发/重设封面
window.desktop.onMediaProgress((p) => {
  if (!p || !mediaActive()) return;
  media = { ...media, pos: Number(p.pos) || 0, dur: Number(p.dur) || 0 };
  updateMusicProgress();
  noteLyricsProgress(); // 歌词时钟随 ≤1Hz 进度校正
  syncProgressTimer();  // 真实时间轴到达后停掉本地估算定时器
});
window.desktop.getMediaState().then((s) => { if (s && s.has && !media.has) { media = s; renderMusicCard(); } }).catch(() => {});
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
const DOCK_MAX = 6; // 常驻应用上限（另加末尾全部应用键，共 7 项）
function dockFreqApps() {
  return uniqueApps(dockApps || pathsOf(appsData.dock), new Set(), DOCK_MAX);
}
// 历史 Dock：只显示最近 30 分钟内打开过的应用（最多 3 个）；过期的旧记录不常驻，0/1/2/3 自然变化
const HISTORY_WINDOW_MS = 30 * 60 * 1000;
function dockHistoryApps() {
  const known = knownPaths(), seen = new Set(), out = [], now = Date.now();
  for (const u of usageList) {
    if (out.length >= 3) break;
    if (!known.has(u.path) || seen.has(u.path) || !u.ts || now - u.ts > HISTORY_WINDOW_MS) continue;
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
    // 排序交给整理模式拖拽，右键只留高频动作
    items.push(
      { label: '自定义常驻 Dock', ico: 'view_grid', fn: () => openDrawer('dock') },
      { sep: true },
      { label: '从 Dock 移除', ico: 'delete', danger: true, fn: () => removeDockApp(app) },
    );
  } else {
    items.push({ sep: true }, { label: '不再显示', ico: 'delete', danger: true, fn: () => {
      window.desktop.removeUsage(app.path);
      usageList = usageList.filter(u => u.path !== app.path);
      buildDock(); buildHome();
      toast(`已从历史移除「${app.name}」`);
    } });
  }
  showMenu(e.clientX, e.clientY, items);
}
function buildDockRecent() {
  // 历史区按时间独立展示，不参与首页固定区域去重
  const rec = $('#dock-recent');
  syncZone(rec, dockHistoryApps(), (app) => dockButton(app, 'usage'), (el, app) => {
    const title = app.name + (app.ts ? ` · 最近打开 ${formatHistoryTime(app.ts)}` : '');
    if (el.title !== title) { el.title = title; el.setAttribute('aria-label', title); }
  });
  rec.title = rec.children.length ? '最近 30 分钟打开的应用（最多 3 个）' : '';
  $('#dock-sep').hidden = !rec.children.length;
}
// 历史区只在项过期时需要定时刷新；数据变化已由 onUsageChanged 覆盖，不再每 30s 全量重建 DOM
let dockRecentTimer = null;
function scheduleDockRecent() {
  if (dockRecentTimer) { clearTimeout(dockRecentTimer); dockRecentTimer = null; }
  let next = Infinity;
  for (const a of dockHistoryApps()) if (a.ts) next = Math.min(next, a.ts + HISTORY_WINDOW_MS);
  if (!Number.isFinite(next)) return;
  dockRecentTimer = setTimeout(() => {
    dockRecentTimer = null;
    buildDockRecent();
    scheduleDockRecent();
  }, Math.max(1000, next - Date.now() + 500));
}
function buildDock() {
  const freq = $('#dock-freq');
  syncZone(freq, dockFreqApps(), (app) => dockButton(app, 'freq'));
  // 「全部应用」键恒在末尾（不带 data-path，拖拽排序时不会被当成可排序项）
  let all = freq.querySelector('.dock-all');
  if (!all) {
    all = document.createElement('button');
    all.className = 'dock-item dock-all';
    all.dataset.name = '全部应用';
    all.title = '全部应用（长按 / 右键打开桌面菜单）';
    all.innerHTML = icon('view_grid');
    all.addEventListener('click', () => openDrawer(false));
    // 右键复用桌面菜单，不单独维护一套入口
    bindLongPress(all, (e) => { e.stopPropagation(); showBlankMenu(e.clientX, e.clientY); });
  }
  if (freq.lastElementChild !== all) freq.appendChild(all);
  buildDockRecent();
  scheduleDockRecent();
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
let pickTarget = null; // null | 'page' | 'dock' | 'folder' | 'video' | 'music'
const PICK_TITLES = { page: '添加到拓展页', dock: '自定义常驻 Dock', music: '更换音乐应用' };
const pickTitle = (target) => (target === 'folder' || target === 'video') ? `添加到${zoneTitle(target)}` : PICK_TITLES[target];
function buildDrawer() {
  const grid = $('#drawer-grid');
  const dockMode = pickTarget === 'dock';
  const musicMode = pickTarget === 'music';
  const dockSet = new Set(dockMode ? pathsOf(dockFreqApps()) : []);
  // 显式指定且仍已安装的应用算“已选中”；未指定时高亮落在「自动匹配」行
  const explicitMusic = !!(musicApps && musicApps.length);
  const pickedMusic = musicMode && explicitMusic
    ? ((musicApps || []).find(p => p && knownPaths().has(p)) || null)
    : null;
  grid.classList.toggle('dock-picker', dockMode);
  grid.classList.toggle('music-picker', musicMode);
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
    }
    b.appendChild(makeTile(app));
    const s = document.createElement('span');
    s.textContent = app.name;
    b.appendChild(s);
    b.addEventListener('click', () => {
      if (pickTarget === 'page') addAppToPage(app);
      else if (pickTarget === 'video') addVideoApp(app);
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
  $('#drawer-title').textContent = pickTarget ? pickTitle(pickTarget) : '全部应用';
  $('#drawer').hidden = false;
  $('#organize-bar').hidden = true; // 抽屉打开时避免整理工具条遮挡标题与搜索栏
  const search = $('#drawer-search');
  search.placeholder = pickTarget === 'dock' ? '搜索全部应用，点击添加或移除…'
    : pickTarget === 'music' ? '搜索应用，点击设为音乐卡应用…' : '搜索应用…';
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

// ---------- 全局搜索（Ctrl+K）：快捷入口 + 应用 / 功能 / 页面 ----------
// 命令面板式：空查询只给 4 个快捷入口；输入后单行结果分组，↑↓ 切换高亮，Enter 执行，Esc 关闭
// 搜索行图标：与 sketch 一致的 1.8px 描边系统图标（避免实心字形的重量感）
const SICON = {
  apps: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="6.6" height="6.6" rx="1.6"/><rect x="13.4" y="4" width="6.6" height="6.6" rx="1.6"/><rect x="4" y="13.4" width="6.6" height="6.6" rx="1.6"/><rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.6"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2.1"/><circle cx="8" cy="16" r="2.1"/></svg>',
  windows: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="3.5" width="7.6" height="7.6" rx="1.2"/><rect x="12.9" y="3.5" width="7.6" height="7.6" rx="1.2"/><rect x="3.5" y="12.9" width="7.6" height="7.6" rx="1.2"/><rect x="12.9" y="12.9" width="7.6" height="7.6" rx="1.2"/></svg>',
  wifi: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2.5 9a15 15 0 0 1 19 0M5.5 12.5a10 10 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.2" r="1.05" fill="currentColor" stroke="none"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2.4"/><circle cx="9" cy="10" r="1.5"/><path d="M4.5 17l4.3-4.3 3 3L15 11.5l4.5 4.5"/></svg>',
  move: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>',
  monitor: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4.5" width="18" height="12.5" rx="2"/><path d="M9 21h6M12 17v4"/></svg>',
  layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
};
// 常用功能保留多处便捷入口（搜索里直接搜到 Windows 设置 / 网络 / 蓝牙 / 护眼），
// 只精简排版，不压缩常用目标的到达路径
const SEARCH_ACTIONS = [
  { title: 'MateTV 设置', ico: 'settings', kw: '设置 桌面 外观 毛玻璃 指针 光晕 追光 开机自启 隐私', fn: () => openSettings() },
  { title: 'Windows 设置', ico: 'windows', kw: 'windows 系统 设置', fn: () => launch('ms-settings:', 'Windows 设置') },
  { title: '网络设置', ico: 'wifi', kw: 'wlan wifi 无线 网络', fn: () => launch('ms-settings:network-wifi', '网络') },
  { title: '蓝牙设置', ico: 'bt', kw: '蓝牙 设备 bt', fn: () => launch('ms-settings:bluetooth', '蓝牙') },
  { title: '夜间光', ico: 'eye', kw: '护眼 夜间 亮度 眼睛', fn: () => launch('ms-settings:nightlight', '夜间光') },
  { title: '更换壁纸…', ico: 'image', kw: '壁纸 背景 图片 视频 桌面', fn: () => window.desktop.pickWallpaper() },
  { title: '整理桌面', ico: 'move', kw: '整理 桌面 编辑 布局 排序', fn: () => enterOrganize() },
  { title: '全部应用', ico: 'apps', kw: '应用 全部 列表 安装', fn: () => openDrawer(false) },
  { title: '新建拓展屏', ico: 'add', kw: '拓展 屏 页面 新建 添加', fn: () => addExtPage() },
  { title: '控制中心', ico: 'sliders', kw: '控制 中心 音量 亮度 快捷', fn: () => openControl() },
  { title: `管理${zoneTitle('folder')}文件夹`, ico: 'folder', kw: '文件夹 常用 管理', fn: () => openDrawer('folder') },
  { title: '恢复默认壁纸', ico: 'refresh', kw: '壁纸 恢复 默认 背景', fn: () => window.desktop.clearWallpaper() },
  { title: '显示原桌面', ico: 'monitor', kw: '原桌面 windows 最小化', fn: () => window.desktop.showOriginalDesktop() },
  { title: '恢复默认首页布局', ico: 'refresh', kw: '卡片 恢复 删除 首页 布局', fn: () => restoreAllCards() },
];
const SEARCH_ORDER = ['应用', '功能', '页面'];
const SEARCH_HOT = ['MateTV 设置', '更换壁纸…', '整理桌面', '全部应用'];
// 与 sketch 搜索组件一致的细线图标（描边而非实心字形）
const ICO_LINE_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
let searchQuery = '', searchIdx = -1;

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
const searchItems = () => [...document.querySelectorAll('#search-body .search-item')];
function setSearchActive(i, scroll = true) {
  const list = searchItems();
  if (!list.length) { searchIdx = -1; return; }
  searchIdx = ((i % list.length) + list.length) % list.length;
  list.forEach((el, k) => el.classList.toggle('is-active', k === searchIdx));
  if (scroll) list[searchIdx].scrollIntoView({ block: 'nearest' });
}
// 搜索面板打开时的键盘语义：输入框保持焦点，↑↓ 在结果间循环高亮，Enter 执行高亮项
function handleSearchKey(e) {
  if (e.isComposing || e.keyCode === 229) return false; // 输入法选词优先
  const key = e.key;
  if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Enter') return false;
  const list = searchItems();
  if (key === 'Enter') {
    if (!list.length) return false; // 空查询/无结果：把 Enter 留给快捷入口与默认行为
    e.preventDefault(); e.stopPropagation();
    list[Math.max(0, searchIdx)]?.click();
    return true;
  }
  if (!list.length) return false; // 快捷入口/空态：保留默认方向键导航
  e.preventDefault(); e.stopPropagation();
  setSearchActive(searchIdx + (key === 'ArrowDown' ? 1 : -1));
  return true;
}
function addSearchItem({ title, app, ico, q, fn }) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'search-item';
  b.tabIndex = -1; // 焦点留在输入框，由 ↑↓/Enter 驱动
  if (app) b.appendChild(makeTile(app));
  else {
    const s = document.createElement('span');
    s.className = 'si-ico';
    s.innerHTML = SICON[ico] || icon(ico || 'more');
    b.appendChild(s);
  }
  const t = document.createElement('span');
  t.className = 'si-title';
  appendHighlight(t, title, q);
  b.appendChild(t);
  b.addEventListener('click', () => { closeSearch(); fn(); });
  b.addEventListener('pointerenter', () => {
    const i = searchItems().indexOf(b);
    if (i >= 0) setSearchActive(i, false);
  });
  $('#search-body').appendChild(b);
}
// 空查询：一行 4 个快捷入口，不放长列表与说明文案
function renderQuickEntries(body) {
  const grid = document.createElement('div');
  grid.className = 'search-quick-grid';
  for (const title of SEARCH_HOT) {
    const a = SEARCH_ACTIONS.find(x => x.title === title);
    if (!a) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'search-quick';
    const ic = document.createElement('span');
    ic.className = 'sq-ico';
    ic.innerHTML = SICON[a.ico] || icon(a.ico || 'more');
    const lb = document.createElement('span');
    lb.textContent = a.title;
    b.append(ic, lb);
    b.addEventListener('click', () => { closeSearch(); a.fn(); });
    grid.appendChild(b);
  }
  body.appendChild(grid);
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
  body.scrollTop = 0;
  const raw = searchQuery.trim();
  const q = norm(raw);
  if (!q) {
    searchIdx = -1;
    renderQuickEntries(body);
    return;
  }

  const apps = allApps().filter(a => a.name.toLowerCase().includes(q)).slice(0, 6);
  const acts = SEARCH_ACTIONS.filter(a => `${a.title} ${a.kw}`.toLowerCase().includes(q)).slice(0, 6);
  const pgs = searchPageItems(q).slice(0, 4);
  const groups = { 应用: apps, 功能: acts, 页面: pgs };

  if (!apps.length && !acts.length && !pgs.length) {
    searchIdx = -1;
    const emp = document.createElement('div');
    emp.id = 'search-empty';
    const ic = document.createElement('div');
    ic.className = 'se-ico';
    ic.innerHTML = ICO_LINE_SEARCH;
    const t = document.createElement('div');
    t.textContent = `没有找到「${raw}」`;
    const sub = document.createElement('div');
    sub.className = 'se-sub';
    sub.textContent = '换个应用名或功能关键词试试';
    emp.append(ic, t, sub);
    body.appendChild(emp);
    return;
  }

  for (const g of SEARCH_ORDER) {
    const list = groups[g];
    if (!list.length) continue;
    searchGroup(g);
    if (g === '应用') {
      for (const app of list) addSearchItem({ title: app.name, app, q, fn: () => launchApp(app) });
    } else if (g === '页面') {
      for (const { p, i } of list) addSearchItem({ title: p.name, ico: 'layers', q, fn: () => switchPage(i) });
    } else {
      for (const a of list) addSearchItem({ ...a, q });
    }
  }
  setSearchActive(0, false); // 默认高亮首项，Enter 直达
}
function openSearch(initial = '') {
  closeMenu();
  closeDrawer(); closeSettings(); closeControl();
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
  searchQuery = '';   // 下次打开回到快捷入口
  searchIdx = -1;
  input.value = '';
}
// 结果已收敛为单行小组，直接同步重绘，避免防抖窗口内按 Enter 命中旧结果
$('#search-input').addEventListener('input', (e) => {
  searchQuery = e.target.value;
  renderSearch();
});
$('#search-close').addEventListener('click', closeSearch);
$('#search-pop').addEventListener('click', (e) => { if (e.target.id === 'search-pop') closeSearch(); });

// ---------- 文件夹自定义 ----------
function addFolderApp(app) {
  materializeFolder();
  if (folderCurrent().some(a => a.path === app.path)) return toast(`已在「${zoneTitle('folder')}」中`);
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
    ], { title: `${zoneTitle('folder')}已满（9 格）`, desc: `选择要替换为「${app.name}」的应用` });
    return;
  }
  detachFromOtherHome(app, 'folder');
  materializeFolder();
  folderList = pathsOf(folderCurrent()); // 隐藏重复项与卸载残留不占 9 格
  folderList.push(app.path);
  window.desktop.setSetting('folderApps', folderList);
  rebuildDesktop();
  toast(`已添加「${app.name}」到${zoneTitle('folder')}`);
}

// ---------- 图标矩阵卡 ----------
const FOLDERS = {
  video: { title: '影视', max: 9, backfill: false, match: ['PotPlayer', 'VLC', '爱奇艺', '腾讯视频', '芒果', '哔哩哔哩', 'bilibili', '优酷', 'KMPlayer'] },
  // 覆盖常见桌面/商店/网页封装的流媒体与本地播放器（findApp 为不区分大小写的名称子串匹配）
  music: { title: '音乐', max: 4, backfill: false, match: [
    '网易云', 'QQ音乐', '酷狗', '酷我', '咪咕音乐', '汽水音乐', '千千', '喜马拉雅',
    'Spotify', 'Apple Music', 'iTunes', 'YouTube Music', 'Tidal', 'Amazon Music', 'Deezer', 'SoundCloud',
    'MusicBee', 'foobar2000', 'AIMP', 'Winamp', 'Clementine', 'Strawberry', 'VLC', 'Media Player', 'Groove', 'Zune', 'Music',
  ] },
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
          { label: '重命名', ico: 'more', fn: () => showPrompt(e.clientX, e.clientY - 60, p.name, (v) => { if (v) { p.name = v; savePages(); renderDots(); renderExt(); toast('已重命名'); } }) },
          { label: '删除拓展页', ico: 'delete', danger: true, fn: () => {
            showConfirm(e.clientX, e.clientY, {
              title: '删除拓展页', desc: `「${p.name}」中的应用快捷方式将被移除。`, ok: '删除', danger: true,
              fn: () => {
                extPages.splice(i - BUILTIN.length, 1);
                savePages();
                switchPage(Math.min(pageIdx, pages().length - 1));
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
  // 「+」与页码圆点同组：同一节奏、同一材质语言（不再作为孤立的细线图标挂在右侧）
  pill.appendChild(add);
}
function addExtPage() {
  let n = extPages.length + 1;
  while (extPages.some(p => p.name === '拓展 ' + n)) n++; // 删除中间页后避免重名
  extPages.push({ id: 'p' + Date.now(), name: '拓展 ' + n, apps: [] });
  savePages();
  switchPage(pages().length - 1);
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
  if (!p.apps.length) {
    // 空态：只留一个大虚线加号 + 四个字；右上角添加按钮隐藏，不重复两个入口；grid 本身仍是拖放热区
    const empty = document.createElement('div');
    empty.id = 'ext-empty';
    empty.className = 'ext-empty';
    const add = document.createElement('button');
    add.type = 'button'; add.className = 'ext-empty-add';
    add.title = '添加应用';
    add.innerHTML = `<span class="ext-empty-plus">${icon('add')}</span><span class="ext-empty-label">添加应用</span>`;
    add.addEventListener('click', () => openDrawer('page'));
    empty.appendChild(add);
    grid.appendChild(empty);
  }
  const addBtn = $('#ext-add-btn');
  if (addBtn) addBtn.hidden = !p.apps.length;
}
{
  const extAddBtn = $('#ext-add-btn');
  if (extAddBtn) extAddBtn.addEventListener('click', () => openDrawer('page'));
}
function addAppToPage(app) {
  const p = currentExt();
  if (!p) return;
  if (!p.apps.includes(app.path)) p.apps.push(app.path);
  savePages(); renderExt();
  toast(`已添加「${app.name}」`);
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
  document.body.classList.toggle('page-ext', id === 'ext'); // 仅拓展页显示右上小玻璃时钟；首页及未来其他内置页不受影响
  $$('.scene').forEach(s => s.classList.toggle('active', s.dataset.scene === id));
  if (id === 'ext') renderExt();
  renderDots();
  restorePageFocus(pageIdx);
  if (pageIdx !== lastSavedPage) { lastSavedPage = pageIdx; window.desktop.setSetting('lastPage', pageIdx); }
}

// ---------- 非卡片区域左右滑动切页（跟手位移 + 过界阻尼 + 松手弹性切入/回弹） ----------
let drag = null;
// 过界 160px 后按 .28 阻尼继续位移，松手新页按方向以 48px + 轻缩放弹性入场
const rubberX = (dx) => { const a = Math.abs(dx), lim = 160; return Math.sign(dx) * (a <= lim ? a : lim + (a - lim) * .28); };
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (organizing || dragSess) return; // 整理态由拖拽引擎接管，不触发切页
  if (anyPanelOpen()) return; // 弹层是模态：打开时不响应切页手势
  if (e.target.closest('#dock, button, input, select, .mini-btn, .ext-cell, #drawer, #settings')) return;
  drag = { x: e.clientX, dx: 0, idx: pageIdx, v: 0, ts: performance.now(), moved: false, scene: null, src: e.target, pid: e.pointerId };
});
document.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pid) return;
  const now = performance.now(), dx = e.clientX - drag.x;
  drag.v = drag.v * .6 + ((dx - drag.dx) / Math.max(1, now - drag.ts)) * .4; // 轻扫速度（px/ms）
  drag.dx = dx; drag.ts = now;
  if (!drag.moved && Math.abs(dx) > 6) { drag.moved = true; drag.scene = $('.scene.active'); drag.scene?.classList.remove('swipe-settle'); }
  if (drag.moved && drag.scene) drag.scene.style.transform = `translate3d(${rubberX(dx)}px, 0, 0)`;
});
function endSwipe(commit) {
  const d = drag; drag = null;
  const s = d && d.scene;
  if (!s) return;
  if (d.moved && Math.abs(d.dx) > 12) guardClick(d.src); // 横向拖动后松手不触发卡片 click
  const settle = () => { s.classList.add('swipe-settle'); s.style.transform = ''; setTimeout(() => s.classList.remove('swipe-settle'), 460); };
  if (!commit || performance.now() - lastDragTs < 350) { settle(); return; } // 取消 / 刚拖完卡片排序
  if (Math.abs(d.dx) > 60 || Math.abs(d.v) > .35) {
    s.style.transform = ''; // 旧页立即归位并隐藏，新页由 scene-in 方向滑入
    switchPage(d.idx + (d.dx < 0 ? 1 : -1));
    return;
  }
  settle();
}
document.addEventListener('pointerup', (e) => { if (drag && e.pointerId !== drag.pid) return; endSwipe(true); });
document.addEventListener('pointercancel', (e) => { if (drag && e.pointerId !== drag.pid) return; endSwipe(false); });
addEventListener('blur', () => { if (drag) endSwipe(false); }); // 指针移出窗口 / 失焦兜底，避免场景停在半路
let wheelLock = 0;
document.addEventListener('wheel', (e) => {
  if (anyPanelOpen()) return; // 弹层打开时不切页
  if (Math.abs(e.deltaX) > 40 && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    const now = Date.now();
    if (now - wheelLock > 600) { wheelLock = now; switchPage(pageIdx + (e.deltaX > 0 ? 1 : -1)); }
  }
}, { passive: true });

// ---------- 卡片动作 ----------
function homeLayoutIsDefault() {
  const l = currentHomeLayout();
  if (l.length !== HOME_DEFAULT_LAYOUT.length) return false;
  return l.every((c, i) => {
    const d = HOME_DEFAULT_LAYOUT[i];
    return c.id === d.id && c.type === d.type && (c.zone || '') === (d.zone || '')
      && (c.title || '') === (d.title || ''); // 改名也算布局已修改，空白菜单要能恢复默认
  });
}
function removeHomeCard(id, title) {
  const layout = currentHomeLayout();
  if (layout.length <= 1) { toast('首页至少保留一张卡片'); return; }
  homeLayout = layout.filter(c => c.id !== id).map(c => ({ ...c }));
  window.desktop.setSetting('homeLayout', homeLayout);
  buildHome();
  toast(`已删除「${title}」，可在设置中恢复默认布局`);
}
function renameFolderCard(card, x, y) {
  const id = card.dataset.cardId;
  const desc = currentHomeLayout().find(c => c.id === id);
  if (!desc) return;
  showPrompt(x, y, desc.title || folderCardTitle(card), (v) => {
    const name = v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 12);
    if (!name) return;
    homeLayout = currentHomeLayout().map(c => (c.id === id ? { ...c, title: name } : { ...c }));
    window.desktop.setSetting('homeLayout', homeLayout);
    buildHome();
    toast('已重命名');
  });
}
function openHomeCardMenu(card, e) {
  if (e.target.closest('.mini-btn')) return; // 图标有自己的菜单
  const type = card.dataset.cardType;
  const title = type === 'music' ? '音乐卡' : (folderCardTitle(card) + '文件夹');
  const items = [];
  if (type === 'music') {
    const m = currentMusicApp();
    items.push(
      { label: m ? `打开 ${m.name}` : '打开 Windows 音乐库', ico: 'play', fn: openMusicHome },
      { label: '更换音乐应用…', ico: 'view_grid', fn: () => openDrawer('music') },
    );
    if (musicApps && musicApps.length) items.push({ label: '恢复自动匹配', ico: 'refresh', fn: clearMusicApp });
    items.push({ sep: true });
  } else {
    items.push(
      { label: `管理「${title}」应用`, ico: 'add', fn: () => openDrawer(card.dataset.zone === 'video' ? 'video' : 'folder') },
      { label: '重命名文件夹', ico: 'more', fn: () => renameFolderCard(card, e.clientX, e.clientY - 60) },
      { sep: true },
    );
  }
  items.push({ label: '删除卡片', ico: 'delete', danger: true, fn: () => removeHomeCard(card.dataset.cardId || 'music', title) });
  showMenu(e.clientX, e.clientY, items);
}
function bindHomeCardMenu(card) {
  if (card.dataset.menuBound === '1') return;
  card.dataset.menuBound = '1';
  bindLongPress(card, (e) => openHomeCardMenu(card, e));
  if (card.dataset.cardType === 'music') {
    // 音乐卡播放/暂停/切歌按钮共用卡片长按菜单，同时获得遥控器短按激活语义
    for (const sel of ['#music-play', '#music-prev', '#music-next']) {
      const btn = card.querySelector(sel);
      if (btn) bindLongPress(btn, (e) => openHomeCardMenu(card, e));
    }
  }
}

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

// ---------- 设置（三分类导航：外观 / 桌面 / 系统与隐私） ----------
const SETTING_FIRST_FOCUS = { appearance: '#set-pick-wall', desktop: '#set-organize', system: '#set-show-desktop' };
function setCategory(cat) {
  document.querySelectorAll('.set-nav-item').forEach(b => b.classList.toggle('is-active', b.dataset.cat === cat));
  document.querySelectorAll('.set-page').forEach(p => { p.hidden = p.dataset.cat !== cat; });
  const rows = document.querySelector('.set-page[data-cat="' + cat + '"] .set-rows');
  if (rows) rows.scrollTop = 0;
}
// 键盘/遥控确认切换分类后，焦点进入新页首个控件；鼠标点击则留在标签上（由点击事件区分）
function focusCategoryFirst(cat) {
  const target = document.querySelector('#settings ' + SETTING_FIRST_FOCUS[cat]);
  if (!target || $('#settings').hidden || target.closest('[hidden]')) return false;
  return focusElement(target);
}
function openSettings() {
  markOpener();
  setCategory('appearance');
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
document.querySelectorAll('.set-nav-item').forEach(b => b.addEventListener('click', (e) => {
  setCategory(b.dataset.cat);
  // detail===0：键盘 Enter / 遥控确认；>0：鼠标点击
  if (e.detail === 0) focusCategoryFirst(b.dataset.cat);
  else b.focus({ preventScroll: true });
}));
// 开关行整行可点：只代理 .switch 以外的区域（文字/说明/空白），开关本体交给 label 默认激活，避免重复切换
document.querySelectorAll('#settings-panel .set-row').forEach((row) => {
  const input = row.querySelector('.switch input');
  if (!input) return;
  row.addEventListener('click', (e) => {
    if (e.target.closest('.switch')) return;
    input.click();
  });
});
function applyGlass(on) { document.body.classList.toggle('glass-blur', !!on); }
function applySettings(s) {
  applyGlass(s.glass);
  document.body.classList.toggle('no-glow', !s.glow);
}
function populateSettings(s) {
  $('#set-glass').checked = s.glass;
  $('#set-glow').checked = s.glow;
  $('#set-autostart').checked = s.autostart;
  $('#set-fullscreen').checked = !!s.fullscreen;
  $('#set-lyrics').checked = s.lyrics !== false;
  $('#set-show-weather').checked = s.showTimeWeather !== false;
  setLyricsEnabled(s.lyrics !== false);
  applyTimeWeather(s.showTimeWeather !== false);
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
$('#set-fullscreen').addEventListener('change', (e) => window.desktop.setSetting('fullscreen', e.target.checked));
$('#set-lyrics').addEventListener('change', (e) => window.desktop.setSetting('lyrics', e.target.checked));
$('#set-show-weather').addEventListener('change', (e) => window.desktop.setSetting('showTimeWeather', e.target.checked));
$('#set-quit').addEventListener('click', () => window.desktop.quit());
$('#set-check-update').addEventListener('click', async (e) => {
  const btn = $('#set-check-update');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = '检查中…';
  let r = null;
  try { r = await window.desktop.checkUpdate(); } catch { /* 走失败分支 */ }
  btn.disabled = false;
  if (r && r.ok && r.available) {
    btn.textContent = '发现新版';
    showConfirm(e.clientX, e.clientY, {
      title: '发现新版本 v' + r.latest,
      desc: '当前 v' + r.current + '，前往 GitHub 下载安装包覆盖升级',
      ok: '前往下载',
      fn: () => window.desktop.openReleasePage(),
    });
  } else if (r && r.ok) {
    btn.textContent = '已是最新';
    toast('当前已是最新版本 v' + r.current);
  } else {
    btn.textContent = '重试';
    toast('检查更新失败，请稍后重试');
  }
});
$('#set-pick-wall').addEventListener('click', () => window.desktop.pickWallpaper());
$('#set-default-wall').addEventListener('click', () => window.desktop.clearWallpaper());
$('#set-show-desktop').addEventListener('click', () => { closeSettings(); window.desktop.showOriginalDesktop(); });
$('#set-win-network').addEventListener('click', () => launch('ms-settings:network-wifi', '网络'));
$('#set-win-bt').addEventListener('click', () => launch('ms-settings:bluetooth', '蓝牙'));
$('#set-reset').addEventListener('click', (e) => {
  showConfirm(e.clientX, e.clientY, {
    title: '重置外观设置',
    desc: '毛玻璃恢复关闭，指针光晕恢复开启；不影响壁纸与首页布局。',
    ok: '重置', danger: true,
    fn: () => {
      // 只复位外观开关；首页布局由「恢复首页布局」独立负责，重置不触碰壁纸/拓展页/应用排序
      window.desktop.setSetting('glass', false);
      window.desktop.setSetting('glow', true);
      toast('已重置外观设置');
    },
  });
});
window.desktop.onSettingsChanged((s) => { applySettings(s); populateSettings(s); });
addEventListener('wallpaper-ready', refreshThumb); // 壁纸加载/更换后同步缩略图
addEventListener('wallpaper-ready', () => { renderWallpaperPresets(); }); // 选本地图片/恢复默认后同步内置壁纸选中态

// 内置壁纸缩略图：首次进入设置时载入 5 张随包壁纸，点击即设为当前壁纸
async function renderWallpaperPresets() {
  const box = $('#set-wall-presets');
  if (!box || typeof window.desktop.getWallpaperPresets !== 'function') return;
  try {
    const [presets, s] = await Promise.all([window.desktop.getWallpaperPresets(), window.desktop.getSettings()]);
    box.textContent = '';
    const label = document.createElement('span');
    label.className = 'set-presets-label'; label.textContent = '内置壁纸';
    box.appendChild(label);
    for (const p of presets) {
      const b = document.createElement('button');
      b.className = 'wall-preset' + (s.wallpaper === p.path ? ' active' : '');
      b.title = p.name; b.dataset.id = p.id;
      b.setAttribute('aria-label', `使用壁纸：${p.name}`);
      const img = document.createElement('img');
      img.src = p.url; img.alt = p.name;
      b.appendChild(img);
      b.addEventListener('click', async () => {
        const ok = await window.desktop.setWallpaperPreset(p.id);
        if (!ok) return toast('内置壁纸不可用');
        box.querySelectorAll('.wall-preset').forEach(x => x.classList.toggle('active', x === b));
        toast(`已切换壁纸：${p.name}`);
      });
      box.appendChild(b);
    }
  } catch (e) { console.warn('[wallpaper] presets failed', e); }
}
renderWallpaperPresets();
$('#btn-search').addEventListener('click', () => openSearch());

// ---------- 控制中心 ----------
// 轨道已播放部分用 --p 表示，纯 CSS 渐变绘制，拖动时无需额外元素
function paintRange(el) { if (el) el.style.setProperty('--p', `${el.value}%`); }
function applyQuick(s) {
  $('#cc-wifi-sub').textContent = s.net.connected ? (s.net.ssid || '已连接') : (s.net.unknown ? '打开网络设置' : '未连接');
  $('#cc-wifi').classList.toggle('off', s.net.connected === false && !s.net.unknown);
  $('#cc-bt-sub').textContent = s.bt ? '已开启' : '关闭';
  $('#cc-bt').classList.toggle('off', !s.bt);
  if (s.volume != null && document.activeElement !== $('#cc-volume')) { $('#cc-volume').value = s.volume; $('#cc-vol-val').textContent = s.volume + '%'; }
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
$('#cc-volume').addEventListener('input', (e) => { $('#cc-vol-val').textContent = e.target.value + '%'; paintRange(e.target); });
$('#cc-volume').addEventListener('change', (e) => window.desktop.setVolume(+e.target.value));
$('#cc-brightness').addEventListener('input', (e) => paintRange(e.target));
$('#cc-brightness').addEventListener('change', (e) => window.desktop.setBrightness(+e.target.value));
paintRange($('#cc-volume'));
paintRange($('#cc-brightness'));
$('#cc-app-settings').addEventListener('click', () => { closeControl(); openSettings(); });
$('#cc-win-settings').addEventListener('click', () => launch('ms-settings:', 'Windows 设置'));

window.desktop.onOpenSettings(() => openSettings());
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#control-pop, #btn-control')) closeControl();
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
  // 搜索面板打开时优先接管 ↑↓ / Enter：结果列表高亮循环，输入法组词期间放行
  if (!$('#search-pop').hidden && handleSearchKey(e)) return;
  if (menuEl) { if (!handleMenuKey(e)) e.preventDefault(); return; }
  if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { // 菜单键 / Shift+F10：焦点元素 / 输入框 / 桌面空白
    e.preventDefault();
    const ae0 = document.activeElement;
    if (ae0 && isTextEditable(ae0)) {
      const r0 = ae0.getBoundingClientRect();
      showEditMenu(r0.left + r0.width / 2, r0.bottom, ae0);
      return;
    }
    const el = ae0?.closest?.('[data-tv-menu]');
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
    closeDrawer(); closeSettings(); closeControl(); closeSearch();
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
  if (e.key === 'PageDown' || e.key === 'PageUp') {
    if (anyPanelOpen()) return; // 弹层是模态：打开时不切页
    e.preventDefault(); switchPage(pageIdx + (e.key === 'PageDown' ? 1 : -1)); return;
  }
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
  homeLayout = Array.isArray(cfg.homeLayout) && cfg.homeLayout.length ? cfg.homeLayout : cloneDefaultLayout();
  dockApps = cfg.dockApps || null;
  folderList = cfg.folderApps || null;
  videoOrder = cfg.videoApps || null;
  musicApps = cfg.musicApps || null;
  appsData = await loadApps();
  const st = await window.desktop.getSettings();
  applySettings(st);
  populateSettings(st);
  // 页脚版本号以主进程为准（HTML 里只是兜底初值），避免与 package.json 漂移
  window.desktop.getVersion?.().then((v) => {
    const foot = $('#settings-foot');
    if (v && foot) foot.textContent = 'v' + v;
  }).catch(() => {});
  startWeatherCycle(); // 卡片可见才启动天气刷新循环（已删除则不联网）
  // 先用占位图标出首屏，不等图标提取；首屏构建异常不得中断后续的翻页与图标兜底
  try { buildDock(); buildDrawer(); buildHome(); }
  catch (e) { console.error('[home] initial build failed:', e); }
  switchPage(Math.min(cfg.lastPage || 0, pages().length - 1));
  // 图标兜底：主进程的 get-icons 会等到提取结束才返回，因此不依赖一次性的 icons-ready 广播是
  // 否被错过（缓存命中时它可能早于页面注册监听）；syncZoneIcons 只替换图标本体，重复调用无副作用
  window.desktop.getIcons().then((map) => {
    if (!map || !Object.keys(map).length) return;
    icons = map;
    syncZoneIcons();
    buildHome();
  }).catch(() => {});
})();
