# 拓展页 & 音乐卡：CSS / 渲染代码快照（2026-12-19）

> 给外部模型（GPT）看的上下文包。项目：MateTV Desktop（Electron 桌面 Launcher）。
> 舞台 1536×864 设计稿，`#ui { zoom: var(--s) }` 等比缩放到屏幕物理像素；样式单位按 1536 宽写。
> 源码位置：`renderer/css/style.css`、`renderer/index.html`、`renderer/js/app.js`。

## 0. 设计语言与全局令牌（理解材质/浅壁纸切换用）

```css
:root {
  --r-card: 24px; --r-pill: 999px; --r-icon: 14px;
  --ink: #1c1d24; --ink-2: rgba(28, 29, 36, .62); --ink-3: rgba(28, 29, 36, .45);
  --ease-out: cubic-bezier(.22, .8, .3, 1);
}
body { font-family: "HarmonyOS Sans SC", "Microsoft YaHei UI", sans-serif; }
```

- 玻璃材质：全桌面只有**一套**——`rgba(35,35,35,.20)` 底 + 1px `rgba(255,255,255,.28)` 描边 + `0 12px 32px rgba(0,0,0,.16)` 阴影 + `inset 0 1px 0 rgba(255,255,255,.28)` 高光 + 24px 圆角（唯一基准 = 音乐卡实测参数）；默认「清透」= 所有面 `backdrop-filter: none`，`body.glass-blur`（毛玻璃开关）开启时统一 `blur(28px) saturate(1.25)`。
- **例外**：音乐卡不再是独立材质，而是统一材质的一份；`#ext-panel` 没有独立背景或渐变；`#toast` 是瞬时提示胶囊，保持实底、不参与玻璃族。
- `body.wall-light`：壁纸被判定为浅色时，玻璃上的文字统一转墨色（`--ink` / `--ink-2`），去掉 text-shadow。
- 电视/键盘焦点：`.tv-focus` 与 `:hover` 同样式；鼠标键盘用 `:focus-visible`，统一 `outline: none` 后靠背景/描边/缩放体现。

## 1. 拓展页 CSS（`style.css` L702–L789）

```css
/* ---------- 拓展页：一张和首页同语言的玻璃应用面板（1166 宽 = 首页 bento 行宽，居中） ---------- */
#ext-panel {
  /* 高度按内容行数收缩（1 行 202 / 2 行 308 / 3 行 414），最多 3 行封顶 420，超出的内部滚动；
     空态由 .ext-empty 撑满 3 行，仍是完整面板。固定 420 会让只有 1–2 行应用的页底部空一大块 */
  width: 1166px; height: auto; min-height: 200px; max-height: 420px; padding: 24px 28px 22px;
  border-radius: var(--r-card); display: flex; flex-direction: column; overflow: hidden;
  /* 材质由下方「卡片与 Dock 统一通透玻璃材质」块统一提供 */
}
#ext-head { flex: none; min-height: 42px; display: flex; align-items: center; justify-content: space-between; gap: 18px; margin-bottom: 16px; }
/* 页名当轻量说明字（15px/500、低对比、松字距），不再用大标题压住图标网格；计数交给图标本身 */
#ext-title {
  margin: 0; max-width: 900px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 15px; font-weight: 500; line-height: 22px; letter-spacing: .08em;
  color: rgba(255, 255, 255, .72); text-shadow: 0 1px 4px rgba(0, 0, 0, .35);
}
#ext-add-btn {
  flex: none; display: inline-flex; align-items: center; gap: 7px; height: 42px; padding: 0 18px;
  border-radius: 999px; border: 1px solid rgba(255, 255, 255, .34);
  background: rgba(255, 255, 255, .14); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .3);
  color: rgba(255, 255, 255, .95); font-size: 14px; font-weight: 600; cursor: pointer;
  transition: background .18s, border-color .18s, transform .18s;
}
#ext-add-btn:hover, #ext-add-btn:focus-visible, #ext-add-btn.tv-focus {
  outline: none; background: rgba(255, 255, 255, .26); border-color: rgba(255, 255, 255, .55);
}
#ext-add-btn:active { transform: scale(.96); }
.ext-add-ico { display: inline-flex; width: 18px; height: 18px; }
.ext-add-ico svg { width: 16px; height: 16px; display: block; }

#ext-grid {
  flex: 1; min-height: 0; display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr)); column-gap: 16px; row-gap: 14px;
  grid-auto-rows: 92px; align-content: start; justify-items: center;
  overflow-y: auto; overflow-x: hidden; padding: 2px 4px 2px 0;
}
#ext-grid::-webkit-scrollbar { width: 5px; }
#ext-grid::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, .25); border-radius: 3px; }
.ext-cell { display: flex; flex-direction: column; align-items: center; gap: 8px; width: 100%; min-width: 0; }
.ext-cell span {
  font-size: 13px; font-weight: 500; line-height: 18px; color: rgba(255, 255, 255, .92);
  text-shadow: 0 1px 2px rgba(0, 0, 0, .78), 0 0 10px rgba(0, 0, 0, .5); max-width: 100%;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.ext-app {
  background: none; border: none; padding: 0; cursor: pointer; border-radius: 17px; outline: none;
  transition: transform .18s cubic-bezier(.2, .8, .25, 1);
}
.ext-app .tile { width: 64px; height: 64px; border-radius: 17px; font-size: var(--fp24); }
.ext-app:hover, .ext-app:focus-visible { transform: scale(1.1) translateY(-3px); }
.ext-app:focus-visible { outline: none; }

/* 空态：一个虚线大加号 + 四个字，不写标题/说明/主按钮；整个块可点，居中在面板里 */
.ext-empty {
  grid-column: 1 / -1; grid-row: 1 / span 3; align-self: stretch;
  display: flex; align-items: center; justify-content: center;
}
.ext-empty-add {
  display: flex; flex-direction: column; align-items: center; gap: 12px;
  padding: 8px; border: none; background: none; border-radius: 24px; outline: none;
  color: rgba(255, 255, 255, .92); cursor: pointer;
}
.ext-empty-plus {
  width: 76px; height: 76px; border-radius: 20px; border: 1.5px dashed rgba(255, 255, 255, .5);
  background: rgba(255, 255, 255, .12); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .18);
  color: rgba(255, 255, 255, .9); display: flex; align-items: center; justify-content: center;
  transition: background .18s, border-color .18s, transform .18s;
}
.ext-empty-add svg { width: 28px; height: 28px; }
.ext-empty-label {
  font-size: 14px; font-weight: 500; line-height: 18px; color: rgba(255, 255, 255, .92);
  text-shadow: 0 1px 2px rgba(0, 0, 0, .78), 0 0 10px rgba(0, 0, 0, .5);
  transition: color .18s;
}
.ext-empty-add:hover .ext-empty-plus, .ext-empty-add:focus-visible .ext-empty-plus, .ext-empty-add.tv-focus .ext-empty-plus {
  background: rgba(255, 255, 255, .24); border-color: rgba(255, 255, 255, .75); transform: scale(1.04);
}
.ext-empty-add:active .ext-empty-plus { transform: scale(.96); }
.ext-empty-add:focus-visible .ext-empty-label, .ext-empty-add.tv-focus .ext-empty-label { color: #fff; }
#ext-add-btn[hidden] { display: none; }

/* 浅色壁纸：面板里的页名、应用名与按钮统一切墨字 */
body.wall-light #ext-title { color: rgba(28, 29, 36, .78); text-shadow: none; }
body.wall-light .ext-cell span { color: var(--ink-2); text-shadow: none; }
body.wall-light #ext-add-btn { color: var(--ink); border-color: rgba(28, 29, 36, .2); background: rgba(255, 255, 255, .35); }
body.wall-light .ext-empty-add { color: var(--ink); }
body.wall-light .ext-empty-plus { border-color: rgba(28, 29, 36, .35); background: rgba(255, 255, 255, .35); color: var(--ink); }
body.wall-light .ext-empty-label { color: var(--ink); text-shadow: none; }
```

## 2. 全局统一玻璃材质（`style.css` L933–L983）

拓展页面板与其它玻璃面共用同一套材质，面板自身没有独立背景或渐变。

```css
/* ===== 全局统一玻璃材质（唯一基准 = 音乐卡实测参数，全部来自 :root 变量） ===== */
.home-wide, .home-square, .home-folder, .dock-group, #hero, #ext-panel,
.status-btn, .avatar, #ext-clock, #scene-add, #organize-bar,
#drawer-panel, #settings-panel, #search-panel, #control-pop, #ctx-menu, #mini-prompt {
  background: var(--glass-bg);
  border: var(--glass-border);
  box-shadow: var(--glass-shadow);
  border-radius: var(--glass-radius);
}
/* 轮廓例外：55px 圆钮、20px 页码加号保持正圆；拓展页小时钟与整理工具条保持胶囊 */
.status-btn, .avatar, #scene-add { border-radius: 50%; }
#ext-clock, #organize-bar { border-radius: var(--r-pill); }

/* ===== 毛玻璃开关：唯一 blur 来源，不再有组件常驻或重复的 backdrop-filter ===== */
body.glass-blur .home-wide, body.glass-blur .home-square, body.glass-blur .home-folder,
body.glass-blur .dock-group, body.glass-blur #hero, body.glass-blur #ext-panel,
body.glass-blur .status-btn, body.glass-blur .avatar, body.glass-blur #ext-clock, body.glass-blur #scene-add,
body.glass-blur #organize-bar,
body.glass-blur #drawer-panel, body.glass-blur #settings-panel, body.glass-blur #search-panel,
body.glass-blur #control-pop, body.glass-blur #ctx-menu, body.glass-blur #mini-prompt {
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
}

/* 控制中心 / 设置面板可读性（A 方案）：固定 48% 奶白底 + 中性墨色令牌，
   不随壁纸明暗与毛玻璃开关漂移；描边/阴影/圆角仍走全局玻璃变量。 */
#control-pop, #settings-panel {
  background: rgba(250, 250, 248, .48);
  color: #1c1d24;
  --ink: #1c1d24;
  --ink-2: rgba(28, 29, 36, .62);
  --ink-3: rgba(28, 29, 36, .45);
  --ink-line: rgba(28, 29, 36, .12);
  --panel-fill: rgba(255, 255, 255, .26);
  --panel-fill-hover: rgba(255, 255, 255, .46);
  --panel-fill-dim: rgba(28, 29, 36, .06);
  --panel-icon-bg: rgba(28, 29, 36, .07);
  --panel-icon-hover: rgba(28, 29, 36, .14);
  --panel-track: rgba(28, 29, 36, .20);
  --panel-switch-off: rgba(28, 29, 36, .16);
  --panel-danger: #d5432f;
}
```

容器布局：`.scene.active[data-scene="ext"] { display: flex; align-items: center; justify-content: center; }`，
所以面板高度变化时始终在 `#scenes` 内垂直居中。

## 3. 拓展页 HTML（`index.html` L110–L121）

```html
<!-- 拓展页：一张和首页同语言的玻璃应用面板 -->
<section class="scene" data-scene="ext">
  <div id="ext-panel">
    <header id="ext-head">
      <h2 id="ext-title">拓展</h2>
      <button id="ext-add-btn" type="button" title="添加应用"><span class="ext-add-ico" data-ico="add"></span><span>添加应用</span></button>
    </header>
    <div id="ext-grid" data-sort-zone="ext"></div>
  </div>
</section>
```

## 4. 拓展页渲染 JS（`app.js` L2008–L2066）

```js
function renderExt() {
  const p = currentExt();
  const grid = $('#ext-grid');
  grid.innerHTML = '';
  if (!p) return;
  const title = $('#ext-title');
  if (title) title.textContent = p.name || '拓展页';
  for (const path of p.apps) {
    const app = appByPath(path);
    const cell = document.createElement('div');
    cell.className = 'ext-cell';
    cell.dataset.path = path;
    const b = document.createElement('button');
    b.className = 'ext-app';
    b.title = app.name + '（长按 / 右键打开菜单）';
    b.appendChild(makeTile(app));            // <div class="tile"><img></div>，64px 由 .ext-app .tile 控制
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
$('#ext-add-btn').addEventListener('click', () => openDrawer('page'));
function addAppToPage(app) {
  const p = currentExt();
  if (!p) return;
  if (!p.apps.includes(app.path)) p.apps.push(app.path);
  savePages(); renderExt();
  toast(`已添加「${app.name}」`);
}
```

实测几何（1536 舞台内，Playwright/Electron 自检量得）：面板宽 1166；空态高 414（`.ext-empty` 占 3 行）；
14 个应用 = 2 行 → 高 308；24 个 = 3 行 → 414；26 个 → 封顶 420 且 `#ext-grid` 出现内部滚动。
8 列，图标 64px，面板内左右 padding 28。

## 5. 音乐卡（`.home-music`，570×272）相关 CSS

外层与信息列（`style.css` L231–L235、L302）：

```css
.home-music {
  --mc-cover: 160px;
  display: flex; align-items: stretch; cursor: pointer; isolation: isolate;
  padding: 14px 22px; height: 272px; align-self: start;
}
/* 信息列：宽度 = 570 - 22×2 - 160 - 22 = 344px */
.mc-info { flex: 1 1 auto; min-width: 0; height: 100%; margin-left: 22px;
  padding-top: calc((272px - var(--mc-cover)) / 2 - 14px);
  display: flex; flex-direction: column; align-items: stretch; }
```

### 5.1 音乐卡独立材质（`style.css` 玻璃块之后，2026-12-19 起覆盖首页通用玻璃）

```css
/* 音乐卡：不再有独立材质规则——它就是统一材质的一份（`.home-wide` 命中 §2 的统一块）。
   这套参数（rgba(35,35,35,.20) + 28% 白描边 + 轻阴影 + 24px 圆角 + blur(28px)/1.25）
   现在是全桌面的唯一玻璃基准。 */
```

进度条 + 控制键（`style.css` L353–L404）：

```css
.mc-bottom { flex: none; margin-top: auto; display: flex; flex-direction: column; gap: 8px; }
/* 居中轴：左已播 / 中进度条 / 右总时长，两侧各占等宽 34px，条中轴与下方控制键组中轴同为信息列中线 */
.mc-progress { height: 16px; display: flex; align-items: center; gap: 8px; }
.mc-bar {
  flex: 1; height: 4px; border-radius: 999px; overflow: hidden;
  background: rgba(255, 255, 255, .26); box-shadow: inset 0 1px 1px rgba(0, 0, 0, .22);
}
.mc-bar i {
  display: block; width: 0; height: 100%; border-radius: inherit;
  background: linear-gradient(90deg, rgba(255, 255, 255, .86), #fff);
  transition: width .45s linear;
}
.mc-progress.is-indeterminate .mc-bar { position: relative; }
.mc-progress.is-indeterminate .mc-bar i {
  position: absolute; top: 0; left: 0; width: 30%; transition: none;
  animation: mc-indet 2.2s ease-in-out infinite;
}
@keyframes mc-indet { 0% { left: -32%; } 100% { left: 102%; } }
.mc-time {
  flex: none; width: 34px; font-size: 11.5px; line-height: 16px; font-weight: 500; letter-spacing: .01em;
  color: rgba(255, 255, 255, .84); font-variant-numeric: tabular-nums; white-space: nowrap;
  text-shadow: 0 1px 3px rgba(0, 0, 0, .45);
}
.mc-time-cur { text-align: left; }
.mc-time-dur { text-align: right; }

.mc-actions { height: 42px; display: flex; align-items: center; justify-content: center; gap: 16px; }
.mc-btn {
  border: none; padding: 0; cursor: pointer; color: #fff; outline: none;
  display: inline-flex; align-items: center; justify-content: center;
  transition: transform .18s var(--ease-out), background .18s, opacity .18s;
}
.mc-btn:focus-visible { outline: none; }
.mc-btn svg { display: block; }
.mc-skip {
  width: 34px; height: 34px; border-radius: 50%;
  background: rgba(255, 255, 255, .14); border: 1px solid rgba(255, 255, 255, .22);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .14);
}
.mc-skip svg { width: 17px; height: 17px; }
.mc-skip:hover, .mc-skip.tv-focus { background: rgba(255, 255, 255, .3); transform: scale(1.08); }
.mc-skip:active { transform: scale(.94); }
.mc-play {
  width: 42px; height: 42px; border-radius: 50%;
  background: rgba(255, 255, 255, .82); color: #151722;
  box-shadow: 0 4px 14px rgba(0, 0, 0, .28), inset 0 1px 0 rgba(255, 255, 255, .7);
}
.mc-play svg { width: 19px; height: 19px; }
.mc-play:hover, .mc-play.tv-focus { transform: scale(1.08); background: rgba(255, 255, 255, .96); }
.mc-play:active { transform: scale(.94); }
.mc-play:disabled { opacity: .45; cursor: default; }
```

浅色壁纸（`style.css` L421–L433 相关部分）：

```css
body.wall-light .home-music .mc-sub,
body.wall-light .home-music .mc-time { color: var(--ink-2); text-shadow: none; }
body.wall-light .home-music .mc-bar { background: rgba(28, 29, 36, .2); box-shadow: none; }
body.wall-light .home-music .mc-bar i { background: linear-gradient(90deg, #30323f, #15161d); }
body.wall-light .home-music.is-active .mc-skip { background: rgba(28, 29, 36, .12); border-color: rgba(28, 29, 36, .2); color: var(--ink); box-shadow: none; }
body.wall-light .home-music.is-active .mc-play { background: #1c1d24; color: #fff; box-shadow: 0 6px 16px rgba(0, 0, 0, .22); }
```

中轴推导：信息列 344px = 左时间 34 + gap 8 + `.mc-bar` 260 + gap 8 + 右时间 34；
`.mc-actions` 占满 344px 且 `justify-content: center`，可见按钮组（上首 34 + gap 16 + 播放 42 + gap 16 + 下首 34 = 142）
中心 = 信息列中线；进度条中心也 = 信息列中线。自检实测两者 x 均为 686.25（误差 0px）。
暂停/无时间轴时两侧时间宽度固定 34px 不变，所以加号/不确定进度条仍居中。

## 6. 音乐卡 HTML（`index.html` L92–L101，按钮内 SVG 略）

```html
<div class="mc-bottom">
  <div class="mc-progress" id="music-progress" hidden>
    <span class="mc-time mc-time-cur" id="music-time">0:00</span>
    <div class="mc-bar" id="music-bar" role="progressbar" aria-label="播放进度"
         aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i id="music-progress-fill"></i></div>
    <span class="mc-time mc-time-dur" id="music-duration"></span>
  </div>
  <div class="mc-actions">
    <button class="mc-btn mc-skip mc-prev" id="music-prev" type="button" title="上一首" aria-label="上一首" hidden>…svg…</button>
    <button class="mc-btn mc-play" id="music-play" type="button" title="打开音乐应用" aria-label="打开音乐应用">…svg…</button>
    <button class="mc-btn mc-skip mc-next" id="music-next" type="button" title="下一首" aria-label="下一首" hidden>…svg…</button>
  </div>
</div>
```

## 7. 音乐进度更新 JS（`app.js` L983–L1003）

```js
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
  const text = dur > 0 ? `${elapsed} / ${durText}` : elapsed;      // 仅给 aria-valuetext
  if (timeEl.textContent !== elapsed) timeEl.textContent = elapsed;
  if (durEl && durEl.textContent !== durText) durEl.textContent = durText;
  if (wrap) wrap.classList.toggle('is-indeterminate', dur <= 0);
  const now = String(Math.round(pct));
  if (bar.getAttribute('aria-valuenow') !== now) bar.setAttribute('aria-valuenow', now);
  if (bar.getAttribute('aria-valuetext') !== text) bar.setAttribute('aria-valuetext', text);
}
// formatMediaTime(ms) → "m:ss"（向下取整秒，补零到两位）
```

## 8. 其他相关状态（给 GPT 解释行为用）

- 播放中：`#home-music.is-active.is-playing`；暂停：`.is-paused`；启动器/未绑定：去掉 `is-active`（进度器隐藏，控制区变成一个整行「打开应用 / 打开音乐库」胶囊 `.mc-play[data-mode="open"]`，此时 `.mc-actions { justify-content: stretch }`）。
- `#music-prev` / `#music-next` 在会话不支持时带 `hidden` 属性，只显示中间播放键（42px，仍居中同一轴线）。
- 无时间轴会话（`dur=0`）：`.mc-progress.is-indeterminate`，`#music-duration` 文本为空但保留 34px 宽位，`.mc-bar i` 在条内来回滑动，`#music-time` 只显示已播 `m:ss`。
- 视觉检查图：`preview-ext-14.png`、`preview-ext-empty.png`、`preview-music-media-playing.png`（仓库根，gitignore）。
