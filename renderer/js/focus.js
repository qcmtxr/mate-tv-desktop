// 空间焦点引擎（遥控器导航）
// 设计依据：
//  · 遥控器只有方向键 + 确认键 + 返回键，焦点必须始终可见、移动可预期
//  · 弹层为模态：打开后方向键只在弹层内移动，关闭后焦点回到开启者
//  · 叶子优先：卡片等“容器”若内部还有可聚焦控件，则容器本身不参与导航（成员图标才是目标）
//  · 同行优先：优先命中与当前焦点同一行/列的候选，避免斜向跳跃
//  · 边缘环绕：横向走到头时在同一行内绕回另一侧（Dock、图标行）
//  · 键盘专属：只在按键时移动焦点；鼠标悬停不抢焦点，焦点环交给 :focus-visible 区分来源

// 弹层优先级：高层在前（同时只应有一个打开）
const PANELS = ['#search-pop', '#mini-prompt', '#drawer', '#settings', '#control-pop'];
const LEAF = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

let opener = null;                 // 打开弹层前的焦点元素
const panelMemory = new Map();     // 弹层 -> 上次焦点元素
const pageMemory = new Map();      // 页码 -> { path } | { el }

const q = (s) => document.querySelector(s);

function isVisible(el) {
  if (!el || el.disabled) return false;
  if (el.closest('[hidden]')) return false;
  if (!el.getClientRects().length) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.display !== 'none';
}

function topPanel() {
  for (const sel of PANELS) {
    const el = q(sel);
    if (el && !el.hidden) return { sel, el };
  }
  return null;
}

// 页面级导航区域：当前场景 + Dock + 屏指示条 + 状态栏 + 整理工具条
function pageRoots() {
  return [q('.scene.active'), q('#dock'), q('#scene-bar'), q('#status-icons'), q('#organize-bar')].filter(Boolean);
}

// 取区域内的叶子可聚焦元素（去掉内含其它焦点的容器，避免卡片与图标重复入列）
function leaves(root) {
  if (!root) return [];
  const all = [...root.querySelectorAll(LEAF)].filter(isVisible);
  return all.filter(el => el.tabIndex >= 0 && !all.some(o => o !== el && el.contains(o)));
}

function candidates() {
  const panel = topPanel();
  if (panel) return leaves(panel.el);
  return pageRoots().flatMap(leaves);
}

// 让焦点离开滚动容器可视区时贴边滚入（抽屉/设置列表）
function reveal(el) {
  try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch { /* 忽略 */ }
}

// 遥控器焦点环：不依赖浏览器 :focus-visible 的模态判定，脚本显式标注
let ringEl = null;
function markRing(el) {
  if (ringEl === el) return;
  if (ringEl) ringEl.classList.remove('tv-focus');
  ringEl = el || null;
  if (ringEl) ringEl.classList.add('tv-focus');
}
document.addEventListener('pointerdown', () => markRing(null), true);
document.addEventListener('focusout', (e) => { if (e.target === ringEl) markRing(null); }, true);

function focusTo(el) {
  if (!el) return false;
  el.focus({ preventScroll: true });
  markRing(el);
  reveal(el);
  return true;
}

// 焦点所在的“行组”：向上找第一个含多个可聚焦项的父亲，环绕只在组内发生
function rowGroup(el) {
  let g = el.parentElement;
  while (g && g !== document.body) {
    if (leaves(g).length > 1) return g;
    g = g.parentElement;
  }
  return null;
}

// 按方向挑选目标：先同行/列，再放宽到斜向，最后横向环绕
function pick(els, cur, dir) {
  const a = cur.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  const horiz = dir === 'left' || dir === 'right';
  const sign = (dir === 'right' || dir === 'down') ? 1 : -1;

  let forwardBest = null, forwardScore = Infinity; // 任意候选（斜向兜底）
  let rowBest = null, rowScore = Infinity;         // 同行/列候选
  let wrapBest = null, wrapDist = 0;               // 行尾环绕目标
  let rowPeers = false;                            // 当前行/列是否还有其它可聚焦项
  const group = horiz ? rowGroup(cur) : null;      // 横向环绕只在同一组（卡片/Dock区/网格）内

  for (const el of els) {
    if (el === cur) continue;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    const bx = r.left + r.width / 2;
    const by = r.top + r.height / 2;
    const prim = (horiz ? bx - ax : by - ay) * sign;
    const perp = Math.abs(horiz ? by - ay : bx - ax);
    // 与当前元素在垂直/水平轴上的重叠，用于判断是否“同一行/列”
    const overlap = horiz
      ? Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top)
      : Math.min(a.right, r.right) - Math.max(a.left, r.left);
    const aligned = overlap > Math.min(horiz ? a.height : a.width, horiz ? r.height : r.width) * 0.35;

    if (aligned && Math.abs(prim) > 2) rowPeers = true;
    if (prim > 2) {
      // 斜向也能命中，但代价更高；同行/列优先
      const score = prim + perp * (aligned ? 1.3 : 3.5);
      if (score < forwardScore) { forwardScore = score; forwardBest = el; }
      if (aligned) {
        const s2 = prim + perp * 1.3;
        if (s2 < rowScore) { rowScore = s2; rowBest = el; }
      }
    } else if (horiz && aligned && prim < -2 && group && group.contains(el) && -prim > wrapDist) {
      // 横向走到行尾：同一行反方向最远处 = 环绕目标
      wrapDist = -prim;
      wrapBest = el;
    }
  }
  // 横向且本行还有同伴时，不因斜向候选跳行（Dock/图标行只做行内移动或环绕）
  if (horiz && rowPeers) return rowBest || wrapBest;
  return forwardBest;
}

/** 方向键移动焦点；返回是否发生了移动 */
export function moveFocus(dir) {
  const els = candidates();
  if (!els.length) return false;
  const cur = document.activeElement;
  if (!els.includes(cur)) return focusTo(els[0]);
  const target = pick(els, cur, dir);
  if (!target) return false;
  const ok = focusTo(target);
  // 记录弹层内焦点，下次打开恢复到同一项
  const panel = topPanel();
  if (ok && panel) panelMemory.set(panel.sel, target);
  return ok;
}

/** 供外部把遥控器焦点显式放到某元素（搜索结果、动态列表等） */
export function focusElement(el) {
  return focusTo(el);
}

/** 记录弹层开启前的焦点（嵌套打开时不覆盖） */
export function markOpener() {
  if (opener) return;
  const a = document.activeElement;
  if (a && a !== document.body && !topPanel()) opener = a;
}

/** 弹层打开后设置初始焦点：优先记忆项，其次指定项，最后首个控件；force=指定项优先 */
export function openPanelFocus(sel, preferred, force = false) {
  const el = q(sel);
  if (!el) return false;
  if (opener === null) {
    const a = document.activeElement;
    if (a && a !== document.body && !el.contains(a)) opener = a;
  }
  const mem = panelMemory.get(sel);
  let target = null;
  if (!force && mem && mem.isConnected && el.contains(mem) && isVisible(mem)) target = mem;
  if (!target && preferred) target = typeof preferred === 'string' ? el.querySelector(preferred) : preferred;
  if (!target) target = leaves(el)[0];
  if (target) panelMemory.set(sel, target);
  return focusTo(target);
}

/** 弹层关闭后：若无其它弹层，焦点回到开启者 */
export function closePanelFocus() {
  if (topPanel()) return false;
  const el = opener;
  opener = null;
  if (el && el.isConnected && isVisible(el)) return focusTo(el);
  return false;
}

export function anyPanelOpen() {
  return !!topPanel();
}

/** 切页前记录当前页焦点（用 data-path 以便页面重渲染后仍能找回） */
export function savePageFocus(idx) {
  const a = document.activeElement;
  if (!a || a === document.body || topPanel()) return;
  // 拓展页的 data-path 在 .ext-cell 容器上、可聚焦的是其内部 .ext-app 按钮：
  // 取最近的带 data-path 的祖先作为记忆键，否则重建后元素失联、焦点恢复失效
  const holder = a.dataset?.path ? a : a.closest?.('[data-path]');
  const path = holder ? holder.dataset.path : undefined;
  pageMemory.set(idx, path ? { path } : { el: a });
}

/** 切回某页时恢复焦点 */
export function restorePageFocus(idx) {
  const m = pageMemory.get(idx);
  if (!m) return false;
  let el = null;
  if (m.path) {
    const esc = (window.CSS && CSS.escape) ? CSS.escape(m.path) : m.path;
    const hit = q(`.scene.active [data-path="${esc}"]`) || q(`#dock [data-path="${esc}"]`);
    // 命中容器（如 .ext-cell）时取其内部可聚焦控件；本身就是可聚焦元素则直接用
    el = hit ? (hit.matches(LEAF) ? hit : hit.querySelector(LEAF)) : null;
  } else {
    el = m.el;
  }
  if (!el || !el.isConnected || !isVisible(el)) return false;
  return focusTo(el);
}
