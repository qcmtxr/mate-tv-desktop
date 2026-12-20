# 全局卡片 / 玻璃材质 CSS 代码（2026-12-19，毛玻璃开关修复后）

> 给外部模型（GPT）看的全局卡片系统快照。配套阅读：`docs/css-render-code.md`（拓展页与音乐卡完整 CSS / HTML / JS）。
> 源码：`renderer/css/style.css`（1299 行）。舞台 1536×864 设计稿，`#ui { zoom: var(--s) }` 等比缩放到屏幕宽度。

## 1. 设计令牌（`style.css` L13–L55，摘核心）

```css
:root {
  --s: 1; --stage-h: 864px; --tb: 0px;     /* 视口缩放 / 舞台高 / 任务栏避让 */
  --fp12: 12.8px; --fp14: 14.9px; --fp16: 17.1px; --fp18: 19.2px;
  --fp20: 21.3px; --fp24: 25.6px; --fp30: 32px; --fp36: 38.4px; --fp40: 42.7px; --fp48: 51.2px; --fp60: 64px;
  --r-row: 12px; --r-photo: 16px; --r-icon: 14px; --r-icon-lg: 16px; --r-card: 24px; --r-pill: 999px;
  /* 统一玻璃材质（唯一基准 = 音乐卡实测参数）：全桌面共用这一套 */
  --glass-bg: rgba(35, 35, 35, .20);
  --glass-border: 1px solid rgba(255, 255, 255, .28);
  --glass-shadow: 0 12px 32px rgba(0, 0, 0, .16), inset 0 1px 0 rgba(255, 255, 255, .28);
  --glass-blur: blur(28px) saturate(1.25);
  --glass-radius: 24px;
  /* 墨色（浅色玻璃上）/ 纸色（深色玻璃上） */
  --ink: #1c1d24; --ink-2: rgba(28, 29, 36, .62); --ink-3: rgba(28, 29, 36, .45); --ink-line: rgba(28, 29, 36, .12);
  --paper: #fff; --paper-2: rgba(255, 255, 255, .88); --paper-3: rgba(255, 255, 255, .55);
  --accent: #266efb; --switch-on: #0a59f7;
  --focus: 0 0 0 1.5px rgba(255, 255, 255, .72);
  --shadow: 0 12px 32px rgba(0, 0, 0, .25);
  --ease-spring: cubic-bezier(.34, 1.32, .44, 1); --ease-out: cubic-bezier(.22, .8, .3, 1); --ease-in-out: cubic-bezier(.4, 0, .2, 1);
  --t-fast: .18s; --t-mid: .28s; --t-slow: .42s;
  --e1: 0 6px 18px rgba(0, 0, 0, .2); --e2: 0 12px 32px rgba(0, 0, 0, .26); --e3: 0 20px 48px rgba(0, 0, 0, .42);
  --wall-accent: rgb(150, 132, 196);      /* 壁纸取色，运行时由 data.js 写入 */
}
```

## 2. 舞台与首页 bento 栅格（L78–L87、L162–L188）

```css
#ui {
  position: fixed; left: 0; top: 0; z-index: 2;
  width: var(--stage-w, 1536px); height: var(--stage-h);
  zoom: var(--s);
  display: flex; flex-direction: column;
  /* 底部留白固定 = Dock 高 102 + 间距 24：任务栏显隐时时钟/卡片/页码点原地不动 */
  padding: 35px 69px 126px 45px;
}
#scenes { flex: 1; margin: 26px 0 10px; }
.scene { display: none; height: 100%; }
.scene.active { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; animation: scene-in .38s cubic-bezier(.2, .8, .25, 1); }
.scene.active[data-scene="home"], .scene.active[data-scene="ext"] { display: flex; align-items: center; justify-content: center; }

#home-row {
  display: grid; grid-template-columns: repeat(4, 272px); grid-auto-rows: 272px;
  gap: 26px; align-content: center; justify-content: center;
  /* 卡片 272 高，整体下移 17px：顶边留在视觉原位，多出的高度向下吃掉与页码条的空白 */
  position: relative; top: 17px;
}
/* 卡片基类：大卡 span 2 = 570（2×272+26），方卡 272 */
.home-wide, .home-square {
  position: relative; overflow: hidden; cursor: pointer;
  border-radius: var(--r-card); box-shadow: var(--shadow); outline: none;
  transition: transform .25s cubic-bezier(.2, .8, .25, 1);
  will-change: transform;
}
.home-wide { grid-column: span 2; width: auto; cursor: default; }
.home-square { width: auto; background: #101418; }
.home-wide:hover, .home-square:hover, .home-wide:focus-visible, .home-square:focus-visible {
  transform: translate3d(0, -4px, 0);
}
```

## 3. 全局统一玻璃材质 + 毛玻璃开关（`style.css`，核心）

全桌面只有这一套玻璃材质，参数集中在 `:root` 的五个 `--glass-*` 变量里；
所有玻璃面引用同一组变量，组件自身规则不再各自声明背景 / 描边 / 阴影。
唯一例外（A 方案可读性）：控制中心与设置面板在统一材质块之后固定 `rgba(250,250,248,.48)` 底 + 中性墨色令牌（见 §6）。

```css
:root {
  --glass-bg: rgba(35, 35, 35, .20);
  --glass-border: 1px solid rgba(255, 255, 255, .28);
  --glass-shadow: 0 12px 32px rgba(0, 0, 0, .16), inset 0 1px 0 rgba(255, 255, 255, .28);
  --glass-blur: blur(28px) saturate(1.25);
  --glass-radius: 24px;
}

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
```

**效果矩阵（SMOKE_GLASS / SMOKE_GLASSWALL 实测）**

15 个玻璃面材质与模糊档完全一致，只按形状分圆角：

| 面 | 清透（glass=false） | 磨砂（body.glass-blur） |
|---|---|---|
| 音乐卡 `#home-music` / 文件夹卡 `.home-folder` / 方卡 `.home-square` | `none` | `blur(28px) saturate(1.25)` |
| 拓展页面板 `#ext-panel` | `none` | `blur(28px) saturate(1.25)` |
| Dock `.dock-group` | `none` | `blur(28px) saturate(1.25)` |
| 左上时间卡 `#hero` | `none` | `blur(28px) saturate(1.25)` |
| 右上状态钮 `.status-btn` / 头像 `.avatar` | `none` | `blur(28px) saturate(1.25)` |
| 拓展页小时钟 `#ext-clock` / 整理工具条 `#organize-bar` | `none` | `blur(28px) saturate(1.25)` |
| 页码加号 `#scene-add` | `none` | `blur(28px) saturate(1.25)` |
| 抽屉 / 设置 / 搜索 / 控制中心 / 右键菜单 / 重命名小面板 | `none` | `blur(28px) saturate(1.25)` |

材质实测计算值（15 个面一致）：底 `rgba(35,35,35,.20)`、描边 `1px rgba(255,255,255,.28)`、
阴影 `0 12px 32px rgba(0,0,0,.16)` + `inset 0 1px 0 rgba(255,255,255,.28)`；
圆角：矩形卡 24px / 圆钮 50% / 胶囊 999px。

**`#ext-panel` 说明**：面板自身没有独立背景或渐变，材质完全来自上面的统一材质块；面板为 **L1 轻玻璃**
（与首页卡片 / Dock 同语言：26% 底 + 白字 / 文字投影），左上角页名已移除、仅保留右上「添加应用」，
空态时添加键隐藏且页头收起；`body.wall-light` 下只切文字墨色（`.ext-cell span` / `#ext-add-btn` / `.ext-empty-*`），材质不变。

**`#toast` 说明**：Toast 是瞬时提示胶囊，保持 `rgba(46,48,51,.9)` 实底、不参与玻璃族，
保证任何壁纸上文字都可读；它没有 `backdrop-filter`，也不在统一材质清单里。

## 4. 首页其它卡片

**文件夹卡（272×272，3×3，62px 图标）**（L190–L223）：

```css
.home-folder {
  width: auto; border-radius: var(--r-card); cursor: pointer;
  padding: 14px 18px; display: flex; flex-direction: column; overflow: hidden;
}
.hf-grid { flex: 1; min-height: 0; display: grid; align-content: center; align-items: center; justify-items: center; }
.home-folder[data-cols="3"] .hf-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: repeat(3, minmax(0, 1fr));
  column-gap: 2px; row-gap: 4px;
}
.home-folder .hf-grid .mini-btn {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
  width: 100%; max-width: 96px; padding: 0; margin: 0; border-radius: 16px;
  background: transparent; cursor: pointer; transition: background .18s;
}
.home-folder[data-cols="3"] .hf-grid .mini-btn .tile {
  width: 62px; height: 62px; border-radius: 17px; font-size: var(--fp24);
  box-shadow: 0 4px 10px rgba(0, 0, 0, .24), inset 0 1px 0 rgba(255, 255, 255, .18);
  transition: transform .18s cubic-bezier(.2, .8, .25, 1), box-shadow .18s;
}
.home-folder .hf-grid .mini-btn:hover .tile,
.home-folder .hf-grid .mini-btn.tv-focus .tile,
.home-folder .hf-grid .mini-btn:focus-visible .tile {
  transform: scale(1.06); box-shadow: 0 8px 18px rgba(0, 0, 0, .3), inset 0 1px 0 rgba(255, 255, 255, .22);
}
```

**图标基类**（L441–L453）：

```css
.mini-btn { background: none; border: none; padding: 0; cursor: pointer; border-radius: var(--r-icon); outline: none; transition: transform .18s cubic-bezier(.2, .8, .25, 1); }
.mini-btn:hover, .mini-btn:focus-visible { transform: scale(1.14); z-index: 2; }
.mini-btn:focus-visible { outline: none; }
.tile {
  width: 32px; height: 32px; border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  font-size: var(--fp14); font-weight: 600; color: #fff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .25);
}
.tile img { width: 100%; height: 100%; border-radius: 10px; object-fit: cover; }
.tile.has-ico { background: rgba(255, 255, 255, .06) !important; box-shadow: none; }
.home-folder .mini-btn .tile { width: 52px; height: 52px; border-radius: var(--r-icon); font-size: var(--fp18); }
```

**左上时间天气卡 `#hero`（仅首页）**（L113–L148，结构与排版）：

```css
#hero {
  position: absolute; left: 45px; top: 28px; z-index: 4;
  display: flex; align-items: center; gap: 18px;
  padding: 14px 24px 14px 26px; border-radius: var(--r-card);
  color: #fff; text-shadow: 0 1px 6px rgba(0, 0, 0, .3);
  cursor: default;
}
#hero[hidden] { display: none !important; }
body.page-ext #hero { display: none !important; }
#hero.tv-focus, #hero:focus-visible { outline: none; background: rgba(255, 255, 255, .26); border-color: rgba(255, 255, 255, .58); }
#clock { font-size: 44px; font-weight: 600; line-height: 46px; letter-spacing: .4px; font-variant-numeric: tabular-nums; }
#date-line { margin-top: 3px; display: flex; align-items: center; gap: 7px; font-size: 14.5px; font-weight: 500; line-height: 19px; color: rgba(255, 255, 255, .88); }
.hc-div { width: 1px; height: 46px; flex: none; background: rgba(255, 255, 255, .3); }
#dl-wtemp { font-size: 27px; font-weight: 500; line-height: 30px; font-variant-numeric: tabular-nums; }
#dl-wdesc { font-size: 13px; font-weight: 500; line-height: 18px; color: rgba(255, 255, 255, .86); white-space: nowrap; }
/* 顶部背景偏亮或整张壁纸浅色：只切墨字，玻璃材质不变 */
body.wall-light #hero, body.wall-top-light #hero { color: var(--ink); text-shadow: none; }
body.wall-light #date-line, body.wall-top-light #date-line,
body.wall-light #dl-wdesc, body.wall-top-light #dl-wdesc { color: var(--ink-2); }
body.wall-light .hc-div, body.wall-top-light .hc-div { background: rgba(28, 29, 36, .16); }
```

**拓展页右上小时钟 `#ext-clock`**（L150–L160）：

```css
#ext-clock {
  display: none; align-items: center; justify-content: center;
  height: 46px; padding: 0 18px; border-radius: 999px; flex: none;
  font-size: 20px; font-weight: 600; line-height: 1; letter-spacing: .02em;
  font-variant-numeric: tabular-nums; white-space: nowrap;
  color: #fff; text-shadow: 0 1px 6px rgba(0, 0, 0, .3);
}
body.page-ext #ext-clock { display: inline-flex; }
body.wall-light #ext-clock, body.wall-top-light #ext-clock { color: var(--ink); text-shadow: none; }
```

**音乐卡 `.home-music`**：570×272，结构见 `docs/css-render-code.md` §5–§8；材质见上文 §3。

## 5. 右上角按钮 / Dock / 页码条

```css
/* 右上状态钮与头像：55px 圆；背景/描边/阴影由「全局统一玻璃材质」块提供，这里只留形状 */
.status-btn {
  width: 55px; height: 55px; border-radius: 50%;
  color: #fff; display: flex; align-items: center; justify-content: center;
  cursor: pointer; transition: background .2s;
}
.status-btn:hover { background: rgba(255, 255, 255, .26); }
.status-btn svg { width: 25px; height: 25px; }
.status-btn:focus-visible { outline: none; background: rgba(255, 255, 255, .26); }
.avatar {
  width: 55px; height: 55px; border-radius: 50%;
  color: #fff; display: flex; align-items: center; justify-content: center;
  font-size: var(--fp16); font-weight: 600; cursor: pointer;
}
.avatar:hover, .avatar:focus-visible { outline: none; background: rgba(255, 255, 255, .26); }
body.wall-light .status-btn, body.wall-light .avatar,
body.wall-top-light .status-btn, body.wall-top-light .avatar { color: var(--ink); }
.status-btn.off { opacity: .45; }

/* Dock：贴底 bottom = 任务栏高 + 15px；组内图标 62px，组容器高 102、圆角 24 */
#dock-wrap { position: absolute; left: 0; right: 0; bottom: calc(var(--tb) + 15px); display: flex; justify-content: center; }
#dock { display: flex; align-items: center; min-height: 102px; }
.dock-group {
  display: flex; align-items: center; gap: 16px;
  min-height: 102px; padding: 18px 20px;
}
/* 注：#dock-group 的背景/描边/阴影/圆角全部由「全局统一玻璃材质」块提供 */
.dock-item {
  position: relative; width: 62px; height: 62px; border-radius: var(--r-icon-lg);
  border: none; cursor: pointer; display: flex; align-items: center; justify-content: center;
  font-size: var(--fp18); font-weight: 600; color: #fff; outline: none;
  box-shadow: 0 3px 11px rgba(0, 0, 0, .35), inset 0 1px 0 rgba(255, 255, 255, .25);
  transition: transform .22s cubic-bezier(.2, .8, .25, 1), box-shadow .22s;
}
.dock-item:hover, .dock-item:focus-visible { transform: translateY(-7px) scale(1.22); box-shadow: var(--focus), 0 11px 22px rgba(0, 0, 0, .5); z-index: 3; }
.dock-item:active { transform: translateY(-3px) scale(1.08); }
.dock-item img { width: 100%; height: 100%; border-radius: var(--r-icon-lg); object-fit: cover; pointer-events: none; }
.dock-item::after {
  content: attr(data-name);
  position: absolute; bottom: calc(100% + 10px); left: 50%;
  transform: translateX(-50%) translateY(3px);
  background: rgba(12, 12, 20, .88); border: 1px solid rgba(255, 255, 255, .09);
  color: #fff; font-size: var(--fp12); font-weight: 400;
  padding: 5px 10px; border-radius: 8px; white-space: nowrap;
  opacity: 0; pointer-events: none; transition: all .2s;
}
.dock-item:hover::after, .dock-item:focus-visible::after { opacity: 1; transform: translateX(-50%) translateY(0); }
.dock-sep { flex: 0 0 3px; align-self: center; width: 3px; height: 24px; margin: 0 12px; border-radius: var(--r-pill); background: rgba(255, 255, 255, .58); }

/* 页码条：贴 Dock 上方 8px（底边 = --tb + 125） */
#scene-bar { position: absolute; left: 0; right: 0; bottom: calc(var(--tb) + 125px); display: flex; justify-content: center; align-items: center; }
#scene-pill { display: flex; align-items: center; gap: 10px; background: none; border-radius: 11px; padding: 0; box-shadow: none; }
.scene-dot { width: 6px; height: 6px; border-radius: 3px; border: none; padding: 0; cursor: pointer; background: var(--paper-3); transition: all .3s cubic-bezier(.2, .8, .25, 1); }
.scene-dot.active { width: 13px; background: #fff; box-shadow: 0 0 8px rgba(255, 255, 255, .6); }
#scene-add { flex: none; width: 20px; height: 20px; cursor: pointer; color: rgba(255, 255, 255, .92); display: flex; align-items: center; justify-content: center; transition: background .18s, border-color .18s, transform .18s; }
#scene-add svg { width: 12px; height: 12px; }
#scene-add:hover, #scene-add:focus-visible { outline: none; background: rgba(255, 255, 255, .26); border-color: rgba(255, 255, 255, .55); color: #fff; }
#scene-add:active { transform: scale(.94); }
```

> 后续覆盖注意：`style.css` 后段（L821 起）有排版重构覆盖，例如 `#scene-pill { background: none; padding: 0; backdrop-filter: none; box-shadow: none; gap: 12px; }`、`.scene-dot { width: 12px; height: 12px; border-radius: 6px; }`、`.scene-dot.active { width: 19px; height: 12px; }`、`#scene-add` 的相关定位/尺寸调整，以及 `#settings-panel { width: 552px; padding: 38px; max-height: 82%; overflow-y: auto; }` 等。

## 6. 浮层 / 面板（与首页卡片同一套玻璃材质 + 白字）

`index.html` 给 `#drawer-panel`、`#settings-panel`、`#search-panel` 挂了 class `glass-chip`（无独立 CSS 规则，样式走 ID）。
材质与首页卡片完全一致（见 §3），面板自身规则只保留尺寸与内部排版。

**控制中心 / 设置面板可读性例外（A 方案，2026-12-20）**：这两面在统一材质块之后固定
`rgba(250,250,248,.48)` 奶白底 + 中性墨色令牌（墨字/墨分隔线/墨图标底），不再随 `body.wall-light`
切换、也不随毛玻璃开关变化；描边、阴影、圆角仍走全局玻璃变量，冒烟契约 `glassUnified` 按面白名单放行 `.48` 底。

```css
/* 遮罩 */
#drawer, #settings { position: absolute; inset: 0; z-index: 10; background: rgba(5, 5, 12, .35); display: flex; align-items: center; justify-content: center; }
#settings { z-index: 12; }

/* 抽屉 848 / 设置 460（后段调到 552）；背景/描边/阴影/圆角来自统一材质块 */
#drawer-panel { width: 848px; max-height: 78%; padding: 22px 26px; display: flex; flex-direction: column; }

/* 全局搜索 */
#search-panel {
  width: 680px; max-height: 560px;
  display: flex; flex-direction: column; overflow: hidden;
}

/* 控制中心 380px；内部 2×2 磁贴 / 滑杆 */
#control-pop {
  position: absolute; top: 108px; right: 45px; z-index: 14;
  width: 380px; padding: 18px;
  display: flex; flex-direction: column; gap: 14px;
}
.cc-tile { padding: 11px 26px 11px 11px; border-radius: var(--r-row); background: rgba(255, 255, 255, .42); border: 1px solid rgba(255, 255, 255, .35); color: var(--ink); }
.cc-slider { padding: 9px 12px; border-radius: var(--r-row); background: rgba(255, 255, 255, .42); border: 1px solid rgba(255, 255, 255, .35); }

/* 右键 / 长按菜单：同一套玻璃材质 + 白字；浮起阴影来自统一材质块 */
#ctx-menu {
  position: fixed; z-index: 40; min-width: 218px; max-width: 300px;
  padding: 8px;
}
.menu-item { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 14px; border: none; border-radius: var(--r-row); background: none; color: var(--ink); font-size: var(--fp16); cursor: pointer; transition: background .15s; }
.menu-item:hover { background: rgba(28, 29, 36, .08); }
.menu-item.danger { color: #d5432f; }

/* 整理模式工具条：胶囊轮廓 + 与其它面完全相同的玻璃材质（浅色壁纸下切墨字） */
#organize-bar {
  position: absolute; top: 108px; right: 45px; z-index: 16;
  display: flex; align-items: center; gap: 10px;
  padding: 10px 12px;
  color: #fff;
}

/* Toast：深色胶囊 */
#toast {
  position: absolute; left: 50%; bottom: 130px; z-index: 20;
  transform: translateX(-50%) translateY(8px);
  background: rgba(28, 29, 36, .82); color: #fff;
  font-size: var(--fp14); padding: 10px 18px; border-radius: var(--r-pill);
  opacity: 0; pointer-events: none; transition: all .25s cubic-bezier(.2, .8, .25, 1);
}
#toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
```

## 7. 交互与动画

- `:hover` 与 `.tv-focus`（TV 遥控焦点类）同视觉；键鼠用 `:focus-visible`，统一 `outline: none`，用背景/描边/缩放表达。
- 卡片悬浮：`.home-wide/.home-square` 上移 4px；文件夹内图标 `.tile` 放大 1.06 并把阴影加深；
  Dock 图标 `translateY(-7px) scale(1.22)` + 焦点环 `--focus` + 更重阴影；音乐卡控制键 `scale(1.08)`；
  拓展页应用 `.ext-app` `scale(1.1) translateY(-3px)`（`.ext-app.tv-focus` 同）。
- 场景切换：`.scene.active` 入场动画 `scene-in`（由 `--scene-dir` 控制方向），主页卡片 `card-in` 错峰 0/0.05/0.1/0.15s。
- 抽屉/设置/搜索面板入场：`dialog-up / dialog-pop`（弹性曲线 `--ease-spring`）。

## 8. 毛玻璃开关的机制与本次修复

渲染层（`renderer/js/app.js`）：

```js
function applyGlass(on) { document.body.classList.toggle('glass-blur', !!on); }
function applySettings(s) {
  applyGlass(s.glass);
  document.body.classList.toggle('no-glow', !s.glow);
}
$('#set-glass').addEventListener('change', (e) => window.desktop.setSetting('glass', e.target.checked));
window.desktop.onSettingsChanged((s) => { applySettings(s); populateSettings(s); });
// 主进程 main.js：setSetting('glass', bool) → config.glass → 广播 settings-changed；托盘菜单「毛玻璃高斯模糊」走同一入口
// 配置校验 main/config.js：SETTING_BOOL 含 'glass'，buildSettings 输出 glass: config.glass === true
```

**之前「开关无效」的原因**：昨天为可读性把 `#ext-panel` 和 `.home-wide.home-music` 的 `backdrop-filter` 写成了常驻（音乐卡还用更高权重压过 `body.glass-blur` 档），而首页最显眼的就是这两张卡；开关实际只让文件夹卡/Dock/状态钮从 `none` 变成 `blur(24px)`，观感上等于没反应。

**统一改造（当前状态）**：
- 全桌面收敛为**一套**玻璃材质：参数集中在 `:root` 的五个 `--glass-*` 变量（见 §3），15 个玻璃面全部引用同一组变量。
- 旧的多档白玻璃（卡片 15% / Dock 35% / 弹层 56% / 菜单·搜索 90–96%）全部删除；音乐卡不再是「独立材质」，而是统一材质的一份。
- `backdrop-filter` 只剩一处来源（`body.glass-blur` 块，15 个选择器共用 `var(--glass-blur)`）：清透态所有面统一 `none`，开关打开统一 `blur(28px) saturate(1.25)`。
- 圆角只有形状差异：矩形卡 24px / 圆钮 50% / 胶囊 999px；材质参数四处一致。
- 回归：`SMOKE_GLASS=1`（15 面材质/圆角/模糊 + 60 帧帧率）与 `SMOKE_GLASSWALL=1`（红/绿森林/白/黑四壁纸，材质不随壁纸漂移 + `wall-light` 自适应）全部通过。
- 自检环境注意：`main.js` 在 `SMOKE_TEST` 下强制 `config.glass = false`，所以 `SMOKE_EXT / SMOKE_INDICATOR` 里拓展页面板断言的是 `backdrop-filter: none`；磨砂路径由 `SMOKE_GLASS` 单独覆盖。
