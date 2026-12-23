'use strict';
// 冒烟自检台：仅在 SMOKE_TEST=1 时由 main.js 动态加载；生产打包 build.files 不含本目录
// 场景分支的执行顺序、SMOKE_* 名称、截图文件名与抽离前完全一致
const fs = require('fs');
const path = require('path');
const { writeWallpapers } = require('./wallpapers');
const pkgVersion = require('../package.json').version; // 页脚版本号断言以 package.json 为准

let ctx = null;                // main.js 注入的运行时上下文
let iconsReadyPending = false;
let smokeFailed = false;       // 任一聚合 checks.all === false 即置位

// 聚合 checks 统一登记；失败时由 quitSmoke 在正常收尾后带非零码退出。
function recordSmokeChecks(checks) {
  if (checks && checks.all === false) smokeFailed = true;
}

// 统一退出入口：失败时仍走 app.quit() 触发 main.js 的 before-quit 收尾（还原任务栏、flush 配置、杀子进程），
// 收尾完成后在钩子里 app.exit(1)。Electron 下 process.exitCode 不生效（实测 app.quit() 恒为 0）。
function quitSmoke(app, forceFail = false) {
  if (!smokeFailed && !forceFail) return app.quit();
  app.once('before-quit', () => app.exit(1));
  return app.quit();
}

// 冒烟截图落盘目录：源码运行写仓库根（便于文档引用）；打包(asar)运行 appRoot 只读，改写 userData
function shotPath(c, name) {
  return path.join(c.appRoot.includes('app.asar') ? c.app.getPath('userData') : c.appRoot, name);
}

// ===== 玻璃材质分级契约（SMOKE_GLASS / SMOKE_GLASSWALL 共用） =====
// 分级：L1 轻玻璃 .26（音乐卡 / 首页卡 / Dock / 拓展页面板）/ L2 中玻璃 .70（控制中心·抽屉）
//       L3 阅读玻璃 .78（桌面设置·搜索）/ L4 强玻璃 .86（右键菜单·确认弹窗·小型输入弹窗）；
// 描边（1px 白 .46）、阴影（双层 inset 高光 + 轻阴影）、圆角、模糊四维度全局统一，只有底色按等级递增。
// 圆角按形状分三档：矩形卡 24px / 正圆 50% / 胶囊 999px（只有轮廓不同，材质完全一致）。
// 注：#ctx-menu（右键菜单 + 确认弹窗，与 #mini-prompt 共用同一条 L4 规则）属动态创建，
//     不在此静态 15 面表内；其运行时底色由 SMOKE_PANELS 与实机审计核对。
const GLASS_SEL = {
  music: '#home-music', folder: '#home-folder', dock: '.dock-group', hero: '#hero',
  status: '.status-btn', avatar: '#avatar', extClock: '#ext-clock', ext: '#ext-panel',
  sceneAdd: '#scene-add', organize: '#organize-bar',
  drawer: '#drawer-panel', settings: '#settings-panel', search: '#search-panel',
  control: '#control-pop', mini: '#mini-prompt',
};
const GLASS_RECT = ['music', 'folder', 'dock', 'hero', 'ext', 'drawer', 'settings', 'search', 'control', 'mini'];
const GLASS_CIRCLE = ['status', 'avatar', 'sceneAdd'];
const GLASS_PILL = ['extClock', 'organize'];
// 舞台 zoom 缩放下 1px 描边计算值约 0.8px，按范围校验；底色按 L1–L4 分级期望校验
const GLASS_TIER = {
  L1: 'rgba(250, 250, 248, 0.26)',   // 音乐卡 / 首页卡 / Dock / Hero / 状态钮 / 整理条 / 拓展页面板
  L2: 'rgba(250, 250, 248, 0.70)',   // 控制中心 / 全部应用抽屉
  L3: 'rgba(250, 250, 248, 0.78)',   // 桌面设置 / 搜索面板
  L4: 'rgba(250, 250, 248, 0.86)',   // 右键菜单 + 确认弹窗 / 小型输入弹窗
};
const GLASS_TIER_OF = {
  music: 'L1', folder: 'L1', dock: 'L1', hero: 'L1', status: 'L1', avatar: 'L1',
  extClock: 'L1', sceneAdd: 'L1', organize: 'L1', ext: 'L1',
  control: 'L2', drawer: 'L2',
  settings: 'L3', search: 'L3',
  mini: 'L4',
};
// 底色按等级校验：计算样式会丢弃尾随 0（.70 → 0.7），故用数值比较而非字符串比较
const glassAlpha = (bg) => { const m = /rgba?\(([^)]+)\)/.exec(bg || ''); if (!m) return null; const p = m[1].split(',').map((x) => parseFloat(x)); return p.length >= 4 ? p[3] : 1; };
const glassUnified = (s, k) => {
  const a = glassAlpha(s.bg), b = glassAlpha(GLASS_TIER[GLASS_TIER_OF[k]]);
  return a != null && b != null && Math.abs(a - b) < 0.005
    && parseFloat(s.bw) >= 0.75 && parseFloat(s.bw) <= 1.1 && s.bc === 'rgba(255, 255, 255, 0.46)'
    && /rgba\(24, 26, 34, 0\.2\) 0px 12px 32px 0px/.test(s.sh)
    && /rgba\(255, 255, 255, 0\.55\) 0px 1px 0px 0px inset/.test(s.sh)
    && /rgba\(30, 30, 36, 0\.08\) 0px -1px 0px 0px inset/.test(s.sh);
};
const glassRadiusOk = (s, k) => GLASS_RECT.includes(k) ? s.r === '24px'
  : (GLASS_CIRCLE.includes(k) ? s.r === '50%' : s.r === '999px');
const isNonEmptyCss = (s) => typeof s === 'string' && s.trim().length > 0;
// 防止选择器表被清空后 [].every() 恒真：必须覆盖全部 15 个玻璃面才允许通过
const glassAll = (st, pred) => {
  const keys = Object.keys(GLASS_SEL);
  return keys.length >= 15 && keys.every(k => st[k] && pred(st[k], k));
};

// 「改造前」对照组：把旧白色半透明玻璃临时注入回同一批组件（仅截图用，不写入 style.css）。
// 旧桌面并不是一套材质，而是四档白玻璃混用：卡片 15% / Dock 35% / 弹层 56% / 菜单·搜索 90–96%。
const OLD_GLASS_CSS = `
.home-wide, .home-square, .home-folder, #hero, .status-btn, .avatar, #ext-panel {
  background: rgba(255, 255, 255, .15) !important;
  border: 1px solid rgba(255, 255, 255, .4) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .4), 0 12px 32px rgba(0, 0, 0, .26) !important;
}
.home-wide, .home-square, .home-folder { border-radius: 16px !important; }
#hero { border-radius: 28px !important; }
.status-btn, .avatar { border-radius: 50% !important; }
.dock-group {
  background: rgba(255, 255, 255, .35) !important;
  border: 1px solid rgba(255, 255, 255, .16) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .09), 0 12px 32px rgba(0, 0, 0, .25) !important;
  border-radius: 24px !important;
}
#drawer-panel, #settings-panel, #control-pop {
  background: rgba(255, 255, 255, .56) !important;
  border: 1px solid rgba(255, 255, 255, .4) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .5), 0 12px 32px rgba(0, 0, 0, .25) !important;
  border-radius: 24px !important;
}
#search-panel {
  background: rgba(255, 255, 255, .96) !important;
  border: 1px solid rgba(255, 255, 255, .6) !important;
  box-shadow: 0 18px 48px rgba(0, 0, 0, .32), inset 0 1px 0 rgba(255, 255, 255, .85) !important;
  border-radius: 24px !important;
}
#ctx-menu, #mini-prompt {
  background: rgba(255, 255, 255, .9) !important;
  border: 1px solid rgba(255, 255, 255, .4) !important;
  box-shadow: 0 12px 32px rgba(0, 0, 0, .28), 0 0 0 1px rgba(28, 29, 36, .06), inset 0 1px 0 rgba(255, 255, 255, .55) !important;
  border-radius: 24px !important;
}
#organize-bar {
  background: rgba(20, 20, 28, .74) !important;
  border: 1px solid rgba(255, 255, 255, .22) !important;
  box-shadow: 0 12px 32px rgba(0, 0, 0, .32), inset 0 1px 0 rgba(255, 255, 255, .18) !important;
  border-radius: 999px !important;
}
#ext-clock {
  background: rgba(255, 255, 255, .15) !important;
  border: 1px solid rgba(255, 255, 255, .4) !important;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .4), 0 12px 32px rgba(0, 0, 0, .26) !important;
  border-radius: 999px !important;
}
#scene-add { background: none !important; border: none !important; box-shadow: none !important; border-radius: 0 !important; }
body.glass-blur .home-wide, body.glass-blur .home-square, body.glass-blur .home-folder,
body.glass-blur .dock-group, body.glass-blur #hero, body.glass-blur #ext-panel,
body.glass-blur .status-btn, body.glass-blur .avatar, body.glass-blur #ext-clock,
body.glass-blur #organize-bar, body.glass-blur #drawer-panel, body.glass-blur #settings-panel,
body.glass-blur #search-panel, body.glass-blur #control-pop, body.glass-blur #ctx-menu,
body.glass-blur #mini-prompt {
  backdrop-filter: blur(24px) saturate(1.6) !important;
  -webkit-backdrop-filter: blur(24px) saturate(1.6) !important;
}`;

// 第二轮浅白玻璃候选：仅供 SMOKE_GLASS_CANDIDATES 运行时注入，不修改生产 CSS。
// 关模糊使用较低白底和较强边缘；开模糊提高白底，保持 28px/1.25 滤镜不变。
const GLASS_CANDIDATE_CSS = {
  a: `:root {
    --glass-bg: rgba(255, 255, 255, .14);
    --glass-border: 1px solid rgba(255, 255, 255, .34);
    --glass-shadow: 0 12px 32px rgba(0, 0, 0, .20), inset 0 1px 0 rgba(255, 255, 255, .36);
  }
  body.glass-blur {
    --glass-bg: rgba(255, 255, 255, .26);
    --glass-border: 1px solid rgba(255, 255, 255, .28);
    --glass-shadow: 0 12px 32px rgba(0, 0, 0, .16), inset 0 1px 0 rgba(255, 255, 255, .28);
  }`,
  b: `:root {
    --glass-bg: rgba(250, 250, 252, .18);
    --glass-border: 1px solid rgba(255, 255, 255, .38);
    --glass-shadow: 0 12px 32px rgba(0, 0, 0, .20), inset 0 1px 0 rgba(255, 255, 255, .40);
  }
  body.glass-blur {
    --glass-bg: rgba(250, 250, 252, .32);
    --glass-border: 1px solid rgba(255, 255, 255, .32);
    --glass-shadow: 0 12px 32px rgba(0, 0, 0, .16), inset 0 1px 0 rgba(255, 255, 255, .32);
  }`,
  c: `:root {
    --glass-bg: rgba(244, 246, 248, .20);
    --glass-border: 1px solid rgba(255, 255, 255, .42);
    --glass-shadow: 0 12px 32px rgba(0, 0, 0, .22), inset 0 1px 0 rgba(255, 255, 255, .44);
  }
  body.glass-blur {
    --glass-bg: rgba(244, 246, 248, .36);
    --glass-border: 1px solid rgba(255, 255, 255, .36);
    --glass-shadow: 0 12px 32px rgba(0, 0, 0, .18), inset 0 1px 0 rgba(255, 255, 255, .36);
  }`,
};
// 音乐卡带持续合成动画（呼吸/旋转），窗口被遮挡时 capturePage 可能先拿到旧合成帧：
// 强制重绘并丢弃预热帧后再截最终帧，保证截图与当前 DOM 状态一致。
async function captureFresh(win, rect, file) {
  for (let i = 0; i < 2; i++) {
    win.webContents.invalidate();
    try { await win.webContents.capturePage(rect); } catch { /* 忽略预热失败 */ }
    await new Promise((res) => setTimeout(res, 35));
  }
  win.webContents.invalidate();
  await new Promise((res) => setTimeout(res, 45));
  const img = await win.webContents.capturePage(rect);
  fs.writeFileSync(file, img.toPNG());
}

// 图标提取完成回调：SMOKE_ICONS 全量提取 + 首页截图后退出（由 extractIcons 收尾）
function onIconsReady() {
  if (!ctx) { iconsReadyPending = true; return; }
  if (!process.env.SMOKE_ICONS) return;
  const { app, win } = ctx;
  setTimeout(async () => {
    try { await captureFresh(win, undefined, shotPath(ctx, 'preview-icons.png')); }
    catch (e) { console.error('[smoke] icon capture failed', e); }
    console.log('[smoke] icons done');
    app.quit();
  }, 1500);
}

// 自检场景入口：ctx = { app, win, config, saveConfig, smtc, MEDIA_MOCK, appRoot, screen }
function startSmoke(c) {
  ctx = c;
  const { app, win, config, saveConfig, smtc, MEDIA_MOCK, appRoot, screen, BrowserWindow, shell } = c;
  const smokeShotPath = (name) => shotPath(c, name);
  if (iconsReadyPending) { iconsReadyPending = false; onIconsReady(); }
  if (process.env.SMOKE_TEST && process.env.SMOKE_WALL) {
    // 壁纸协议诊断：img 加载状态 + 协议 fetch 状态 + 未处理 rejection 捕获
    setTimeout(() => { win.webContents.executeJavaScript("window.addEventListener('unhandledrejection',e=>console.error('[diag] rejection:',e.reason&&e.reason.message)); true").catch(() => {}); }, 1000);
    setTimeout(() => {
      win.webContents.executeJavaScript(`(async () => {
        const img = document.querySelector('#wallpaper img');
        let proto = 'no-src';
        if (img && img.src) { try { const r = await fetch(img.src); proto = r.status + ' ' + r.headers.get('content-type'); } catch (e) { proto = 'fetch-err ' + e.message; } }
        return JSON.stringify({ hasImg: !!img, complete: img && img.complete, natural: img && img.naturalWidth, src: img && img.src ? img.src.slice(0, 80) : null, proto });
      })()`).then((r) => console.log('[smoke-wall]', r)).catch((e) => console.error('[smoke-wall] eval failed:', e.message));
    }, 6000);
    setTimeout(() => { console.log('[smoke-wall] done'); app.quit(); }, 9000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_DOCK) {
    // 常驻 Dock 选择器回归：长按 Dock 图标 → 菜单「自定义常驻 Dock」→ 多选加入/移出，配置自动还原
    const before = JSON.stringify({ dockApps: config.dockApps ?? null, folderApps: config.folderApps ?? null, videoApps: config.videoApps ?? null, musicApps: config.musicApps ?? null });
    const js = (c) => win.webContents.executeJavaScript(c);
    const cap = async (name) => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(smokeShotPath(name), img.toPNG()); } catch (e) { console.error('[smoke] capture failed', e); } };
    const state = async (tag) => console.log(`[smoke] ${tag}`, await js(
      "JSON.stringify({drawer:!document.querySelector('#drawer').hidden,title:document.querySelector('#drawer-title').textContent,picked:[...document.querySelectorAll('#drawer-grid .drawer-app.is-dock')].map(e=>e.dataset.name),dock:[...document.querySelectorAll('#dock-freq .dock-item[data-path]')].map(e=>e.dataset.name)})"
    ));
    setTimeout(() => js(`(() => {
      const el=document.querySelector('#dock-freq .dock-item[data-path]'); if(!el) return 'no-item';
      const r=el.getBoundingClientRect();
      el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2,button:0,pointerId:1,pointerType:'mouse'}));
      return 'down'; })()`), 7000);
    setTimeout(() => js("document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:0,clientY:0,button:0,pointerId:1,pointerType:'mouse'})); true"), 8100);
    setTimeout(() => js(`(() => {
      const b=[...document.querySelectorAll('#ctx-menu .menu-item')].find(x=>x.textContent.includes('自定义常驻 Dock')); if(!b) return 'no-menu';
      b.click(); return 'opened'; })()`), 8400);
    setTimeout(async () => { await state('after-open'); await cap('preview-dockpicker.png'); }, 8800);
    setTimeout(() => js(`(() => {
      const g=document.querySelector('#drawer-grid'); if(!g.classList.contains('dock-picker')) return 'not-picker';
      const t=[...g.querySelectorAll('.drawer-app:not(.is-dock)')]; if(!t.length) return 'none-to-add';
      t[0].click(); return 'add:' + t[0].dataset.name; })()`), 9200);
    setTimeout(async () => { await state('after-add'); await cap('preview-dockpicker-add.png'); }, 9600);
    setTimeout(() => js(`(() => {
      const t=[...document.querySelectorAll('#drawer-grid .drawer-app.is-dock')]; if(!t.length) return 'none-to-remove';
      const el=t[t.length-1]; el.click(); return 'remove:' + el.dataset.name; })()`), 10000);
    setTimeout(async () => {
      await state('after-remove');
      Object.assign(config, JSON.parse(before)); saveConfig(config);
      console.log('[smoke] dock done'); app.quit();
    }, 10400);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_MENU) {
    // 右键菜单回归：菜单随舞台缩放 / 空白焦点 / Dock 全部应用 / 输入框编辑菜单（复制粘贴闭环）
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const cap = async (name) => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(smokeShotPath(name), img.toPNG()); } catch (e) { console.error('[smoke] capture failed', e); } };
    setTimeout(async () => {
      try {
        const s = parseFloat(await js("getComputedStyle(document.documentElement).getPropertyValue('--s')"));
        console.log('[smoke] menu-blank', s, await js(`(() => {
          document.querySelector('#wallpaper').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 280, clientY: 620 }));
          const m = document.querySelector('#ctx-menu'); if (!m) return 'no-menu';
          const r = m.getBoundingClientRect();
          return JSON.stringify({ parent: m.parentElement?.id, left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), vw: innerWidth, vh: innerHeight, font: getComputedStyle(m.querySelector('.menu-item')).fontSize, title: m.querySelector('.menu-title')?.textContent, hit: document.elementFromPoint(r.left + r.width / 2, r.top + 20)?.closest('#ctx-menu')?.id || null });
        })()`));
        await wait(250);
        console.log('[smoke] menu-blank-before-cap', await js("!!document.querySelector('#ctx-menu')"));
        await cap('preview-menu-blank.png');
        await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
        await wait(120);
        console.log('[smoke] menu-blank-closed', await js("!document.querySelector('#ctx-menu') && document.activeElement === document.body"));
        console.log('[smoke] menu-dock-all', await js(`(() => {
          const el = document.querySelector('#dock-freq .dock-all'); if (!el) return 'no-dock-all';
          el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1200, clientY: 1000 }));
          const out = [...document.querySelectorAll('#ctx-menu .menu-item')].map(x => x.textContent).join('|');
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          return out;
        })()`));
        await js("document.querySelector('#dock-freq .dock-all').click(); true");
        await wait(400);
        console.log('[smoke] menu-edit-empty', await js(`(() => {
          const i = document.querySelector('#drawer-search'); if (!i) return 'no-input';
          i.value = ''; i.focus();
          i.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 500, clientY: 320 }));
          const m = document.querySelector('#ctx-menu'); if (!m) return 'no-menu';
          return JSON.stringify({ inUi: m.parentElement?.id, keepFocus: document.activeElement === i, drawerOpen: !document.querySelector('#drawer').hidden, items: [...m.querySelectorAll('.menu-item')].map(b => b.textContent + ':' + (b.disabled ? 'off' : 'on')) });
        })()`));
        await wait(250); // 等 menu-in 动画结束再截图
        await cap('preview-menu-edit.png');
        console.log('[smoke] menu-edit-selected', await js(`(() => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          const i = document.querySelector('#drawer-search'); i.value = 'QQ音乐'; i.focus();
          i.setSelectionRange(0, 2);
          i.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 500, clientY: 320 }));
          return JSON.stringify([...document.querySelectorAll('#ctx-menu .menu-item')].map(b => b.textContent + ':' + (b.disabled ? 'off' : 'on')));
        })()`));
        await wait(200);
        await cap('preview-menu-edit-selected.png');
        await js("(() => { const b = [...document.querySelectorAll('#ctx-menu .menu-item')].find(x => x.textContent.includes('复制')); if (!b || b.disabled) return 'no-copy'; b.click(); return 'copied'; })()");
        await wait(180);
        // 粘贴闭环：清空输入框 → 右键 → 粘贴 → 应回填刚复制的选区文本
        console.log('[smoke] menu-paste-ready', await js(`(() => {
          const i = document.querySelector('#drawer-search'); i.value = ''; i.focus();
          i.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 500, clientY: 320 }));
          const b = [...document.querySelectorAll('#ctx-menu .menu-item')].find(x => x.textContent.includes('粘贴'));
          return b ? !b.disabled : 'no-paste';
        })()`));
        await js("(() => { const b = [...document.querySelectorAll('#ctx-menu .menu-item')].find(x => x.textContent.includes('粘贴')); if (b) b.click(); return !!b; })()");
        await wait(300);
        console.log('[smoke] menu-pasted', JSON.stringify(await js("document.querySelector('#drawer-search').value")), 'closed', await js("!document.querySelector('#ctx-menu')"), 'focus', await js("document.activeElement?.id"));
        await cap('preview-menu-pasted.png');
        console.log('[smoke] menu done');
        app.quit();
      } catch (e) { console.error('[smoke] menu failed', e); app.quit(); }
    }, 9000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_SEARCH) {
    // 搜索面板回归：4 快捷入口 / 单行分组结果 / ↑↓ 循环高亮 / 输入法 Enter 放行 / Enter 直达 / Esc 复位
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const cap = async (name) => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(smokeShotPath(name), img.toPNG()); } catch (e) { console.error('[smoke] capture failed', e); } };
    setTimeout(async () => {
      try {
        await js("document.querySelector('#btn-search').click(); true");
        await wait(250);
        console.log('[smoke] search-home', await js(`JSON.stringify({
          open: !document.querySelector('#search-pop').hidden, focus: document.activeElement?.id,
          quick: [...document.querySelectorAll('#search-body .search-quick')].map(b => b.textContent),
          items: document.querySelectorAll('#search-body .search-item').length,
          legacy: !!document.querySelector('#search-kbd, #search-foot, #search-chips'),
          rect: (() => { const r = document.querySelector('#search-panel').getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; })()
        })`));
        await cap('preview-search-home.png');
        console.log('[smoke] search-wallpaper', await js(`(() => {
          const i = document.querySelector('#search-input'); i.value = '壁纸'; i.dispatchEvent(new Event('input', { bubbles: true }));
          const groups = [...document.querySelectorAll('#search-body .search-group-title')].map(x => x.textContent);
          const items = [...document.querySelectorAll('#search-body .search-item')].map(b => b.textContent);
          const act = document.querySelector('.search-item.is-active')?.textContent;
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
          const afterDown = document.querySelector('.search-item.is-active')?.textContent;
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
          const afterUp = document.querySelector('.search-item.is-active')?.textContent;
          return JSON.stringify({ groups, items, act, afterDown, afterUp, inline: { sub: document.querySelectorAll('.si-sub').length, go: document.querySelectorAll('.si-go').length }, focus: document.activeElement?.id });
        })()`));
        await wait(150);
        await cap('preview-search-results.png');
        console.log('[smoke] search-common', await js(`(() => {
          const i = document.querySelector('#search-input');
          const out = {};
          for (const [k, q] of [['net', '网络'], ['bt', '蓝牙'], ['eye', '护眼'], ['win', 'Windows']]) {
            i.value = q; i.dispatchEvent(new Event('input', { bubbles: true }));
            out[k] = [...document.querySelectorAll('#search-body .search-item')].map(b => b.textContent);
          }
          return JSON.stringify(out);
        })()`));
        await js(`(() => { const i = document.querySelector('#search-input'); i.value = '网络'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
        await wait(150);
        await cap('preview-search-network.png');
        console.log('[smoke] search-empty', await js(`(() => {
          const i = document.querySelector('#search-input'); i.value = '不存在的应用xyz'; i.dispatchEvent(new Event('input', { bubbles: true }));
          return JSON.stringify({ empty: document.querySelector('#search-empty')?.textContent, items: document.querySelectorAll('.search-item').length, chips: !!document.querySelector('#search-chips') });
        })()`));
        await wait(150);
        await cap('preview-search-empty.png');
        // 输入法组词期间的 Enter 不触发结果；组词结束后 Enter 直达首项（MateTV 设置 → 设置面板）
        console.log('[smoke] search-ime-enter', await js(`(() => {
          const i = document.querySelector('#search-input'); i.value = 'MateTV 设置'; i.dispatchEvent(new Event('input', { bubbles: true }));
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
          const composing = { search: !document.querySelector('#search-pop').hidden, settings: !document.querySelector('#settings').hidden };
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          return JSON.stringify({ composing, afterEnter: { search: !document.querySelector('#search-pop').hidden, settings: !document.querySelector('#settings').hidden } });
        })()`));
        await wait(250);
        await js("document.querySelector('#settings-close').click(); true");
        await wait(120);
        // 空查询点击快捷入口：直达设置并关闭搜索
        console.log('[smoke] search-quick-click', await js(`(() => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
          const q = [...document.querySelectorAll('#search-body .search-quick')].find(b => b.textContent.includes('MateTV 设置'));
          if (!q) return 'no-quick';
          q.click();
          return JSON.stringify({ search: !document.querySelector('#search-pop').hidden, settings: !document.querySelector('#settings').hidden });
        })()`));
        await wait(200);
        await js("document.querySelector('#settings-close').click(); true");
        await wait(100);
        // Esc 关闭并清空；再次 Ctrl+K 打开回到快捷入口
        console.log('[smoke] search-esc', await js(`(() => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
          const i = document.querySelector('#search-input'); i.value = 'QQ'; i.dispatchEvent(new Event('input', { bubbles: true }));
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          const closed = { search: !document.querySelector('#search-pop').hidden, value: i.value };
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
          return JSON.stringify({ closed, reopened: { open: !document.querySelector('#search-pop').hidden, quick: document.querySelectorAll('.search-quick').length, items: document.querySelectorAll('.search-item').length } });
        })()`));
        await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
        console.log('[smoke] search done');
        app.quit();
      } catch (e) { console.error('[smoke] search failed', e); app.quit(); }
    }, 9000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_CONTROL) {
    setTimeout(() => { win.webContents.executeJavaScript("document.querySelector('#btn-control').click(); true").catch(() => {}); }, 8000);
    setTimeout(async () => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(smokeShotPath('preview-control.png'), img.toPNG()); } catch (e) {} console.log('[smoke] control done'); app.quit(); }, 10000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_ORGANIZE) {
    // 回归自检：800ms 长按 → 整理模式 / 菜单，拖拽排序，桌面空白右键菜单
    const before = JSON.stringify({ dockApps: config.dockApps ?? null, folderApps: config.folderApps ?? null, videoApps: config.videoApps ?? null, musicApps: config.musicApps ?? null });
    const js = (c) => win.webContents.executeJavaScript(c);
    const cap = async (name) => {
      try { const img = await win.webContents.capturePage(); fs.writeFileSync(smokeShotPath(name), img.toPNG()); }
      catch (e) { console.error('[smoke] capture failed', e); }
    };
    const state = async (tag) => console.log(`[smoke] ${tag}`, await js(
      "JSON.stringify({org:document.body.classList.contains('organizing'),menu:!!document.querySelector('#ctx-menu'),bar:!document.querySelector('#organize-bar').hidden,dock:[...document.querySelectorAll('#dock-freq .dock-item[data-path]')].map(e=>e.dataset.name)})"
    ));
    setTimeout(() => js(`(() => {
      const el=document.querySelector('#dock-freq .dock-item[data-path]'); if(!el) return 'no-item';
      const r=el.getBoundingClientRect();
      el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2,button:0,pointerId:1,pointerType:'mouse'}));
      return 'down'; })()`), 7000);
    setTimeout(() => js("document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:0,clientY:0,button:0,pointerId:1,pointerType:'mouse'})); true"), 8100);
    setTimeout(async () => { await state('after-longpress'); await cap('preview-organize.png'); }, 8400);
    setTimeout(() => js(`(() => {
      const items=[...document.querySelectorAll('#dock-freq .dock-item[data-path]')]; if(items.length<2) return 'few';
      const a=items[0].getBoundingClientRect(), b=items[1].getBoundingClientRect();
      const x1=a.left+a.width/2,y1=a.top+a.height/2,x2=b.left+b.width/2+18,y2=b.top+b.height/2;
      items[0].dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,clientX:x1,clientY:y1,button:0,pointerId:2,pointerType:'mouse'}));
      document.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:x2,clientY:y2,button:0,buttons:1,pointerId:2,pointerType:'mouse'}));
      document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:x2,clientY:y2,button:0,pointerId:2,pointerType:'mouse'}));
      return 'dragged'; })()`), 8800);
    setTimeout(async () => { await state('after-drag'); await cap('preview-organize-drag.png'); }, 9400);
    setTimeout(() => js("document.querySelector('#wallpaper').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:280,clientY:620})); true"), 9800);
    setTimeout(async () => { await state('after-blankmenu'); await cap('preview-blankmenu.png'); }, 10300);
    setTimeout(() => { Object.assign(config, JSON.parse(before)); saveConfig(config); console.log('[smoke] organize done'); app.quit(); }, 11000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_FOLDERDRAG) {
    // 文件夹卡拖拽回归（需 常用 9 项 + 影视 1 项）：
    // ① 同区拖出再拖回，.tile 不得累积放大 ② 影视项拖出再回位，常用不受影响
    // ③ 跨区有空位 → 移动；目标已满 → 与落点项换位（两区数量不变）
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const orig = { videoApps: config.videoApps ? [...config.videoApps] : null, folderApps: config.folderApps ? [...config.folderApps] : null };
    const snap = async () => JSON.parse(await js(`(() => {
      const info = (sel) => {
        const g = document.querySelector(sel + ' .hf-grid');
        return {
          zone: g ? g.dataset.sortZone || '' : '',
          paths: g ? [...g.querySelectorAll(':scope > [data-path]')].map(x => x.dataset.path) : [],
          tiles: g ? [...g.querySelectorAll('.tile')].map(t => t.offsetWidth) : [],
          empty: !!(g && g.querySelector('.wide-empty')),
          add: !!(g && g.querySelector('.folder-add')),
        };
      };
      return JSON.stringify({ organizing: document.body.classList.contains('organizing'), folder: info('#home-folder'), video: info('#home-video') });
    })()`));
    const centerOf = async (sel) => JSON.parse(await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'null'; const r = el.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`));
    const pointer = (x, y, extra) => `Object.assign({ bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, button: 0, pointerId: 77, pointerType: 'mouse' }, ${JSON.stringify(extra || {})})`;
    // 从 fromSel 中心按住，拖到 blank 再回原位松开（完整走一遍同区“拖出再拖回”）
    const dragOutAndBack = async (fromSel) => {
      const c = await centerOf(fromSel);
      return js(`(() => {
        const src = document.querySelector(${JSON.stringify(fromSel)}); if (!src) return 'no-src';
        const x = ${c.x}, y = ${c.y};
        src.dispatchEvent(new PointerEvent('pointerdown', ${pointer('x', 'y')}));
        document.dispatchEvent(new PointerEvent('pointermove', ${pointer(960, 200, { buttons: 1 })}));
        document.dispatchEvent(new PointerEvent('pointermove', ${pointer('x', 'y', { buttons: 1 })}));
        document.dispatchEvent(new PointerEvent('pointerup', ${pointer('x', 'y')}));
        return 'drag-out-back';
      })()`);
    };
    const dragToPoint = async (fromSel, to) => js(`(() => {
      const src = document.querySelector(${JSON.stringify(fromSel)}); if (!src) return 'no-src';
      const r = src.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      src.dispatchEvent(new PointerEvent('pointerdown', ${pointer('x', 'y')}));
      document.dispatchEvent(new PointerEvent('pointermove', ${pointer(to.x, to.y, { buttons: 1 })}));
      document.dispatchEvent(new PointerEvent('pointerup', ${pointer(to.x, to.y)}));
      return 'drag-to-point';
    })()`);
    const sameSet = (a, b) => a.length === b.length && a.every(p => b.includes(p));
    const widthsOk = (s, w) => s.folder.tiles.length === s.folder.paths.length && s.video.tiles.length === s.video.paths.length
      && s.folder.tiles.every(x => x === w) && s.video.tiles.every(x => x === w);
    setTimeout(async () => {
      const checks = {};
      try {
        await wait(500);
        // 自备夹具（场景前置条件）：常用 9 项 + 影视 1 项。写配置后整页重载，让渲染层按新配置装配；
        // 结束时由下方 orig 还原。缺应用时直接判失败，不让后续断言在空夹具上空转。
        const scanned = JSON.parse(await js('window.desktop.getApps().then(a => JSON.stringify(a.map(x => x.path)))'))
          .filter(p => /\.lnk$/i.test(p));
        if (scanned.length < 10) throw new Error('folderdrag fixture needs >= 10 scanned .lnk apps, got ' + scanned.length);
        config.folderApps = scanned.slice(0, 9);
        config.videoApps = scanned.slice(9, 10);
        saveConfig(config);
        await new Promise((resolve) => { win.webContents.once('did-finish-load', resolve); win.webContents.reload(); });
        await wait(1200);
        await js("document.querySelector('#wallpaper').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:300,clientY:600})); true");
        await wait(250);
        await js("(() => { const b=[...document.querySelectorAll('#ctx-menu .menu-item')].find(e=>e.textContent.includes('整理桌面')); if(b) b.click(); return !!b; })()");
        await wait(450);
        const s0 = await snap();
        checks.initial = s0.organizing === true && s0.video.zone === 'video' && s0.folder.zone === 'folder'
          && s0.folder.paths.length === 9 && s0.video.paths.length === 1 && s0.folder.tiles[0] === 62 && s0.video.tiles[0] === 62;
        const baseFolder = [...s0.folder.paths], baseVideo = [...s0.video.paths];
        const W = s0.folder.tiles[0];

        // ① 同区拖出再拖回 ×3，图标不能变大
        for (let i = 0; i < 3; i++) { await dragOutAndBack('#home-folder .hf-grid > [data-path]:first-child'); await wait(300); }
        const s1 = await snap();
        checks.growthStable = widthsOk(s1, W) && sameSet(s1.folder.paths, baseFolder) && s1.folder.paths.length === 9 && s1.folder.empty === false;

        // ② 影视项拖出再回位，常用不得被清空（原 bug：srcZone 取错 + 写入 folderList）
        await dragOutAndBack('#home-video .hf-grid > [data-path]:first-child'); await wait(300);
        const s2 = await snap();
        checks.videoDragKeepsFolder = s2.folder.paths.length === 9 && s2.folder.empty === false && sameSet(s2.folder.paths, s1.folder.paths)
          && sameSet(s2.video.paths, baseVideo) && widthsOk(s2, W);

        // ③ 影视 → 已满的常用：换位（数量不变，两边内容互换一项）
        const tv = await centerOf('#home-folder .hf-grid > [data-path]:nth-child(4)');
        await dragToPoint('#home-video .hf-grid > [data-path]:first-child', tv); await wait(400);
        const s3 = await snap();
        const swapV = s2.video.paths[0], swapT = s2.folder.paths[3];
        checks.fullTargetSwaps = s3.folder.paths.length === 9 && s3.video.paths.length === 1 && s3.folder.empty === false
          && s3.folder.paths.includes(swapV) && !s3.folder.paths.includes(swapT) && s3.video.paths.includes(swapT) && !s3.video.paths.includes(swapV)
          && widthsOk(s3, W);

        // ④ 常用 → 有位的影视：跨区移动
        const tv2 = await centerOf('#home-video .hf-grid > [data-path]:first-child');
        const movedPath = s3.folder.paths[0];
        await dragToPoint('#home-folder .hf-grid > [data-path]:first-child', tv2); await wait(400);
        const s4 = await snap();
        checks.crossZoneMove = s4.folder.paths.length === 8 && s4.video.paths.length === 2 && s4.folder.add === true
          && !s4.folder.paths.includes(movedPath) && s4.video.paths.includes(movedPath) && widthsOk(s4, W);

        const failed = Object.keys(checks).filter(k => !checks[k]);
        console.log('[smoke] folderdrag-state', JSON.stringify({
          s0: { zone: [s0.video.zone, s0.folder.zone], n: [s0.folder.paths.length, s0.video.paths.length], tile: [s0.folder.tiles[0], s0.video.tiles[0]] },
          s1: { n: [s1.folder.paths.length, s1.video.paths.length], tileMax: Math.max(...s1.folder.tiles) },
          s2: { folder: s2.folder.paths.length, empty: s2.folder.empty, video: s2.video.paths.length },
          s3: { folder: s3.folder.paths.length, video: s3.video.paths.length, swapped: s3.folder.paths.includes(swapV) && s3.video.paths.includes(swapT) },
          s4: { folder: s4.folder.paths.length, video: s4.video.paths.length, add: s4.folder.add },
        }));
        const result = { ...checks, all: failed.length === 0, failed };
        console.log('[smoke] folderdrag-checks', JSON.stringify(result));
        recordSmokeChecks(result);
        console.log('[smoke] folderdrag done');
      } catch (e) { console.error('[smoke] folderdrag failed', e); smokeFailed = true; }
      Object.assign(config, { videoApps: orig.videoApps, folderApps: orig.folderApps });
      saveConfig(config);
      quitSmoke(app);
    }, 3500);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_SMTC) {
    // 真实 SMTC 端到端回归（需外部媒体正在播放，如 Edge）：状态推送 → 卡片渲染 → 切歌/暂停命令
    const js = (c) => win.webContents.executeJavaScript(c);
    const capCard = async (name) => {
      const r = JSON.parse(await js("(() => { const r=document.querySelector('#home-music').getBoundingClientRect(); return JSON.stringify({x:Math.round(r.left-24),y:Math.round(r.top-24),width:Math.round(r.width+48),height:Math.round(r.height+48)}); })()"));
      try { await captureFresh(win, r, smokeShotPath(name)); } catch (e) { console.error('[smoke] capture failed', e); }
    };
    const state = async (tag) => console.log(`[smoke] ${tag}`, await js(`(() => {
      const q = (s) => document.querySelector(s);
      const cover = q('#music-cover'), ico = q('#music-app-icon');
      return JSON.stringify({
        tag: q('#music-tag').textContent, name: q('#music-name').textContent, sub: q('#music-sub').textContent,
        cover: !!cover && !cover.hidden, neutral: !q('#music-neutral').hidden, noMask: !q('#music-backdrop') && !q('.mc-shade'),
        ico: ico && !ico.hidden ? Math.round(ico.getBoundingClientRect().width) : 0,
        playMode: q('#music-play').dataset.mode, playTitle: q('#music-play').title,
        prevHidden: q('#music-prev').hidden, nextHidden: q('#music-next').hidden,
        progressShown: !q('#music-progress').hidden, barWidth: q('#music-progress-fill').style.width, time: q('#music-time').textContent,
        aria: q('#home-music').getAttribute('aria-label'),
      });
    })()`));
    setTimeout(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const click = async (sel) => console.log('[smoke] action', sel, await js(`(() => { document.querySelector('${sel}').click(); return 'clicked'; })()`));
      await state('initial'); await capCard('preview-music-smtc.png');
      if (process.env.SMOKE_SMTC_READONLY) { // 只读观察（不向真实播放器发送任何控制命令）
        console.log('[smoke] smtc readonly done'); app.quit(); return;
      }
      await click('#music-next'); await wait(1800); await state('after-next');
      await click('#music-play'); await wait(1800); await state('after-pause');
      await click('#music-play'); await wait(1800); await state('after-resume');
      await click('#music-prev'); await wait(1800); await state('after-prev');
      console.log('[smoke] smtc done'); app.quit();
    }, 14000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_MEDIA && process.env.SMOKE_MEDIA_NO_TIMELINE && !process.env.SMOKE_LYRICS) {
    // 无时间轴会话（dur=0 / pos=0，如网易云音乐开启 SMTC 后不上报 TimelineProperties）：
    // 进度条不能消失，也不能停在 0:00/0:00 —— 显示不确定进度条 + 已播时间 m:ss，本地时钟 500ms 推进，暂停冻结，切歌归零
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const state = async (tag) => {
      const j = JSON.parse(await js(`(() => {
        const q = (s) => document.querySelector(s);
        const card = q('#home-music'), prog = q('#music-progress');
        return JSON.stringify({
          cls: card.className, name: q('#music-name').textContent, tag: q('#music-tag').textContent,
          playMode: q('#music-play').dataset.mode,           progressShown: !prog.hidden,
          indeterminate: prog.classList.contains('is-indeterminate'),
          time: q('#music-time').textContent, durText: q('#music-duration').textContent, width: q('#music-progress-fill').style.width,
          ariaText: q('#music-bar').getAttribute('aria-valuetext'),
          hasLyrics: card.classList.contains('has-lyrics'),
          fillAnim: getComputedStyle(q('#music-progress-fill')).animationName,
        });
      })()`));
      console.log(`[smoke] ${tag}`, JSON.stringify(j));
      return j;
    };
    setTimeout(async () => {
      try {
        await wait(600);
        const st0 = await state('nt-initial');
        const t0 = st0.time;
        await wait(1700);
        const st1 = await state('nt-ticking');
        // 暂停：时间冻结、保持不确定进度条
        await js("document.querySelector('#music-play').click(); true");
        await wait(400);
        const stPaused = await state('nt-paused');
        await wait(1500);
        const stHold = await state('nt-paused-hold');
        // 恢复：继续走
        await js("document.querySelector('#music-play').click(); true");
        await wait(1300);
        const stResume = await state('nt-resumed');
        // 切歌：时间归零重计
        await js("document.querySelector('#music-next').click(); true");
        await wait(700);
        const stNext = await state('nt-next');
        const toSec = (t) => { const m = /^(\d+):(\d{2})$/.exec(t); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };
        const checks = {
          progressShown: st0.progressShown === true && st0.progressVisible !== false,
          indeterminate: st0.indeterminate === true && stPaused.indeterminate === true,
          elapsedOnly: toSec(st0.time) >= 0 && parseFloat(st0.width) === 0 && st0.ariaText === st0.time && st0.durText === '',
          ticking: toSec(st1.time) === toSec(t0) + 2 && parseFloat(st1.width) === 0 && st1.cls === st0.cls,
          pauseFreezes: stPaused.tag === '已暂停' && stPaused.playMode === 'play' && stHold.time === stPaused.time && stPaused.durText === '',
          resumeContinues: toSec(stResume.time) > toSec(stHold.time) || (toSec(stResume.time) === 0 && stResume.time !== stHold.time),
          nextResets: stNext.name === '第二首测试曲' && toSec(stNext.time) >= 0 && toSec(stNext.time) <= 1 && stNext.indeterminate === true,
          noLyrics: st0.hasLyrics === false,
        };
        const failed = Object.keys(checks).filter(k => !checks[k]);
        const result = { ...checks, all: failed.length === 0, failed };
        console.log('[smoke] no-timeline-checks', JSON.stringify(result));
        recordSmokeChecks(result);
        console.log('[smoke] no-timeline done');
        quitSmoke(app);
      } catch (e) { console.error('[smoke] no-timeline failed', e); quitSmoke(app, true); }
    }, 9000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_MEDIA && process.env.SMOKE_LYRICS) {
    // 音乐卡 v4 常驻歌词回归（SMOKE_LYRICS mock 歌词，不联网）：
    // 歌词自动显示（无需点击，封面/信息并存）/ 同步高亮 / 暂停保持 / 切歌自动重载 / 设置开关
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const plainMode = !!process.env.SMOKE_LYRICS_PLAIN;
    const capCard = async (name) => {
      const r = JSON.parse(await js("(() => { const r=document.querySelector('#home-music').getBoundingClientRect(); return JSON.stringify({x:Math.round(r.left-24),y:Math.round(r.top-24),width:Math.round(r.width+48),height:Math.round(r.height+48)}); })()"));
      try { await captureFresh(win, r, smokeShotPath(name)); } catch (e) { console.error('[smoke] capture failed', e); }
    };
    const state = async (tag) => {
      const j = JSON.parse(await js(`(() => {
        const q = (s) => document.querySelector(s);
        const card = q('#home-music'), view = q('#music-lyrics-view');
        const lines = [...document.querySelectorAll('#music-lyrics .mc-lyric-line')];
        const cur = lines[2] || null;
        const cs = cur ? getComputedStyle(cur) : null;
        const shown = (n) => !!n.textContent && getComputedStyle(n).visibility !== 'hidden' && getComputedStyle(n).display !== 'none';
        return JSON.stringify({
          cardClass: card.className,
          cardW: card.offsetWidth, cardH: card.offsetHeight,
          tag: q('#music-tag').textContent,
          tagHidden: q('#music-tag').hidden || getComputedStyle(q('#music-tag')).display === 'none',
          dotShown: getComputedStyle(q('#music-state-dot')).display !== 'none',
          dotBg: getComputedStyle(q('#music-state-dot')).backgroundColor,
          name: q('#music-name').textContent,
          sub: q('#music-sub').textContent,
          hasLyrics: card.classList.contains('has-lyrics'),
          lyricsShown: !view.hidden && getComputedStyle(view).display !== 'none',
          mode: q('#music-lyrics').dataset.mode,
          curText: cur ? cur.textContent : '',
          prevText: lines[1] ? lines[1].textContent : '',
          nextText: lines[3] ? lines[3].textContent : '',
          visibleCount: lines.filter(shown).length,
          curFont: cs ? cs.fontSize : '', curWeight: cs ? cs.fontWeight : '',
          lines: lines.map(n => ({ t: n.textContent, cls: n.className, shown: shown(n) })),
          progressShown: !q('#music-progress').hidden,
          barWidth: q('#music-progress-fill').style.width, time: q('#music-time').textContent + (q('#music-duration').textContent ? ' / ' + q('#music-duration').textContent : ''),
          playMode: q('#music-play').dataset.mode, playDisabled: q('#music-play').disabled,
          prevHidden: q('#music-prev').hidden, nextHidden: q('#music-next').hidden,
          coverShown: !q('#music-cover').hidden, coverWidth: q('#music-cover').hidden ? 0 : q('#music-cover').offsetWidth,
          artDisplay: getComputedStyle(q('#music-art')).display,
          metaDisplay: getComputedStyle(q('.mc-meta')).display,
          noMask: getComputedStyle(card, '::after').content === 'none' && !q('#music-backdrop') && !q('.mc-shade'),
          aria: card.getAttribute('aria-label'),
        });
      })()`));
      console.log(`[smoke] ${tag}`, JSON.stringify(j));
      return j;
    };
    setTimeout(async () => {
      try {
        const checks = {};
        // 等待懒加载 mock 歌词返回 → 歌词块自动出现（无需任何点击）
        let ready = null;
        for (let i = 0; i < 30; i++) {
          await wait(200);
          ready = JSON.parse(await js("(() => { const q=(s)=>document.querySelector(s), v=q('#music-lyrics-view'), l=q('#music-lyrics').querySelectorAll('.mc-lyric-line'); return JSON.stringify({ shown: !v.hidden && getComputedStyle(v).display !== 'none', cur: l[2] ? l[2].textContent : '', card: q('#home-music').className, name: q('#music-name').textContent, playMode: q('#music-play').dataset.mode }); })()"));
          if (ready.shown) break;
        }
        console.log('[smoke] lyrics-ready', JSON.stringify(ready));
        checks.autoShown = !!ready && ready.shown === true && !!ready.cur;
        const stReady = await state('ready-playing');
        checks.coverWithLyrics = stReady.cardW === 570 && stReady.cardH === 272 && stReady.hasLyrics === true && stReady.lyricsShown === true
          && stReady.coverShown === true && stReady.artDisplay !== 'none' && stReady.metaDisplay !== 'none'
          && stReady.curFont === '15px' && stReady.curWeight === '600' && stReady.visibleCount === 2 && stReady.noMask === true
          && stReady.tagHidden === true && stReady.dotShown === true;
        checks.estimatedProgress = stReady.progressShown === true && stReady.time.includes('/ 3:33') && parseFloat(stReady.barWidth) > 0;
        await capCard('preview-music-media-playing.png');
        await capCard(plainMode ? 'preview-music-lyrics-plain.png' : 'preview-music-lyrics.png');
        if (plainMode) {
          checks.plainLyrics = stReady.mode === 'plain' && stReady.visibleCount === 2 && stReady.prevText !== '' && stReady.nextText !== ''
            && stReady.progressShown === true && stReady.coverShown === true;
        } else {
          checks.syncedLyrics = stReady.mode === 'synced' && stReady.prevText !== '' && stReady.nextText !== ''
            && stReady.progressShown === true && stReady.coverShown === true;
          // 同步高亮：进度 tick 越过下一句 LRC 时间戳后，当前行应变为下一句
          const before = { cur: stReady.curText, time: stReady.time };
          let advanced = null;
          for (let i = 0; i < 40; i++) {
            await wait(250);
            const now = JSON.parse(await js("JSON.stringify({ cur: document.querySelectorAll('#music-lyrics .mc-lyric-line')[2].textContent, time: document.querySelector('#music-time').textContent, prev: document.querySelectorAll('#music-lyrics .mc-lyric-line')[1].textContent, next: document.querySelectorAll('#music-lyrics .mc-lyric-line')[3].textContent })"));
            if (now.cur !== before.cur) { advanced = { before, after: now }; break; }
          }
          console.log('[smoke] lyrics-advance', JSON.stringify(advanced || { before, after: null }));
          checks.highlightAdvances = !!advanced && advanced.after.prev === before.cur;
          await state('lyrics-advanced');
          await capCard('preview-music-lyrics.png');
        }
        // 暂停：歌词保持显示、当前行冻结
        console.log('[smoke] action pause', await js("(() => { document.querySelector('#music-play').click(); return 'clicked'; })()"));
        await wait(400);
        const stPaused = await state('lyrics-paused');
        await wait(1500);
        const stHold = await state('lyrics-paused-hold');
        checks.pauseFrozen = stPaused.lyricsShown === true && stPaused.hasLyrics === true && stPaused.tag === '已暂停'
          && stHold.curText === stPaused.curText && stHold.time === stPaused.time && stHold.lyricsShown === true;
        await capCard(plainMode ? 'preview-music-lyrics-paused-plain.png' : 'preview-music-lyrics-paused.png');
        // 恢复：歌词仍显示
        console.log('[smoke] action resume', await js("(() => { document.querySelector('#music-play').click(); return 'clicked'; })()"));
        await wait(450);
        const stResumed = await state('lyrics-resumed');
        checks.resumeKeepsLyrics = stResumed.lyricsShown === true && stResumed.hasLyrics === true && stResumed.tag === '播放中';
        // 切歌：新曲目自动重载其歌词（mock 第二首歌词不同），无需点击
        console.log('[smoke] action next', await js("(() => { document.querySelector('#music-next').click(); return 'clicked'; })()"));
        let afterNext = null;
        for (let i = 0; i < 30; i++) {
          await wait(200);
          afterNext = JSON.parse(await js("(() => { const q=(s)=>document.querySelector(s), v=q('#music-lyrics-view'), l=q('#music-lyrics').querySelectorAll('.mc-lyric-line'); return JSON.stringify({ name: q('#music-name').textContent, shown: !v.hidden, hasLyrics: q('#home-music').classList.contains('has-lyrics'), cur: l[2] ? l[2].textContent : '', first: l[1] ? l[1].textContent : '' }); })()"));
          if (afterNext.name.includes('第二首') && afterNext.shown && afterNext.cur && (plainMode || afterNext.cur.includes('第二首歌'))) break;
        }
        console.log('[smoke] lyrics-next-track', JSON.stringify(afterNext));
        checks.nextReloads = !!afterNext && afterNext.name === '第二首测试曲' && afterNext.shown === true && afterNext.hasLyrics === true && !!afterNext.cur && (plainMode || afterNext.cur.includes('第二首歌'));
        await state('after-next');
        // 设置开关：关闭 → 歌词隐藏并停请求（封面仍在）；重新开启 → 歌词自动恢复显示
        await js("window.desktop.setSetting('lyrics', false); true");
        await wait(500);
        const stOff = await state('setting-off');
        checks.settingOff = stOff.hasLyrics === false && stOff.lyricsShown === false && stOff.coverShown === true && stOff.progressShown === true;
        await js("window.desktop.setSetting('lyrics', true); true");
        await wait(800);
        const stOn = await state('setting-on');
        checks.settingOn = stOn.hasLyrics === true && stOn.lyricsShown === true;
        const keys = Object.keys(checks);
        const failedKeys = keys.filter(k => !checks[k]);
        const result = { plainMode, ...checks, all: failedKeys.length === 0, failed: failedKeys };
        console.log('[smoke] lyrics-checks', JSON.stringify(result));
        recordSmokeChecks(result);
        console.log('[smoke] lyrics done');
        quitSmoke(app);
      } catch (e) { console.error('[smoke] lyrics failed', e); quitSmoke(app, true); }
    }, 9000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_MEDIA) {
    // 音乐卡 v3 播放态回归（MEDIA_MOCK 假数据）：封面/中性封面 / 进度条与时间增量 / 暂停 / 下一首
    const js = (c) => win.webContents.executeJavaScript(c);
    const variant = process.env.SMOKE_MEDIA_LONG_TITLE ? 'long' : process.env.SMOKE_MEDIA_LIGHT ? 'light' : process.env.SMOKE_MEDIA_NO_THUMB ? 'nothumb' : '';
    const capCard = async (name) => {
      const r = JSON.parse(await js("(() => { const r=document.querySelector('#home-music').getBoundingClientRect(); return JSON.stringify({x:Math.round(r.left-24),y:Math.round(r.top-24),width:Math.round(r.width+48),height:Math.round(r.height+48)}); })()"));
      try { await captureFresh(win, r, smokeShotPath(name)); } catch (e) { console.error('[smoke] capture failed', e); }
    };
    const capVariants = async (name) => {
      await capCard(name);
      if (variant) await capCard(name.replace('.png', `-${variant}.png`));
    };
    const state = async (tag) => {
      const raw = await js(`(() => {
      const q = (s) => document.querySelector(s);
      const card = q('#home-music');
      const cover = q('#music-cover'), neutral = q('#music-neutral'), ico = q('#music-app-icon');
      const name = q('#music-name'), sub = q('#music-sub');
      const nameCs = getComputedStyle(name), subCs = getComputedStyle(sub);
      const bar = q('#music-bar'), fill = q('#music-progress-fill'), timeEl = q('#music-time'), durEl = q('#music-duration'), tagEl = q('#music-tag');
      const icoBox = ico && !ico.hidden ? ico.getBoundingClientRect() : null;
      const time = timeEl.textContent + (durEl && durEl.textContent ? ' / ' + durEl.textContent : ''), width = fill.style.width;
      // 轴对齐：进度条中轴 vs 可见控制键组中轴（应同为信息列中线，误差 < 1px）
      const barRect = bar.getBoundingClientRect();
      const ctlBtns = [...document.querySelectorAll('.mc-actions .mc-btn')].filter(b => !b.hidden && getComputedStyle(b).display !== 'none');
      const barMid = (barRect.left + barRect.right) / 2;
      const ctlMid = ctlBtns.length ? (Math.min(...ctlBtns.map(b => b.getBoundingClientRect().left)) + Math.max(...ctlBtns.map(b => b.getBoundingClientRect().right))) / 2 : 0;
      return JSON.stringify({
        cardClass: card.className,
        tag: tagEl.textContent, tagShown: getComputedStyle(tagEl).display !== 'none',
        name: name.textContent, sub: sub.textContent,
        nameOverflow: name.scrollWidth > name.clientWidth, subOverflow: sub.scrollWidth > sub.clientWidth,
        nameWhiteSpace: nameCs.whiteSpace, subWhiteSpace: subCs.whiteSpace,
        nameFont: nameCs.fontSize, nameWeight: nameCs.fontWeight, subFont: subCs.fontSize, subColor: subCs.color,
        coverShown: !cover.hidden, coverWidth: cover.hidden ? 0 : Math.round(cover.getBoundingClientRect().width),
        coverSrc: cover.hidden ? '' : (cover.getAttribute('src') || '').slice(0, 22),
        noMask: getComputedStyle(card, '::after').content === 'none' && !q('#music-backdrop') && !q('.mc-shade'),
        artOpacity: getComputedStyle(q('#music-art')).opacity, metaOpacity: getComputedStyle(q('.mc-meta')).opacity,
        neutralShown: !neutral.hidden, neutralWidth: neutral.hidden ? 0 : Math.round(neutral.getBoundingClientRect().width),
        recordShown: !q('#music-record').hidden, ico: icoBox ? Math.round(icoBox.width) : 0,
        cardW: Math.round(card.getBoundingClientRect().width), cardH: Math.round(card.getBoundingClientRect().height),
        hasLyrics: card.classList.contains('has-lyrics'),
        lyricsShown: !q('#music-lyrics-view').hidden,
        playMode: q('#music-play').dataset.mode, playTitle: q('#music-play').title,
        playDisabled: q('#music-play').disabled,
        prevHidden: q('#music-prev').hidden, nextHidden: q('#music-next').hidden,
        prevBox: (() => { const r = q('#music-prev').getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width)].join(','); })(),
        nextBox: (() => { const r = q('#music-next').getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width)].join(','); })(),
        progressShown: !q('#music-progress').hidden,
        barWidth: width, time, ariaNow: bar.getAttribute('aria-valuenow'), ariaText: bar.getAttribute('aria-valuetext'),
        barCenter: +barMid.toFixed(2), ctlCenter: +ctlMid.toFixed(2),
        dotShown: getComputedStyle(q('#music-state-dot')).display !== 'none',
        dotBg: getComputedStyle(q('#music-state-dot')).backgroundColor,
        dotMode: card.classList.contains('is-playing') ? 'playing' : card.classList.contains('is-paused') ? 'paused' : '',
        durText: durEl ? durEl.textContent : '',
        nameClip: nameCs.overflow + '/' + nameCs.textOverflow,
        subClip: subCs.overflow + '/' + subCs.textOverflow,
        bottomWithin: (() => { const cr = card.getBoundingClientRect(), br = q('.mc-bottom').getBoundingClientRect(); return br.top >= cr.top - 1 && br.bottom <= cr.bottom + 1 && br.left >= cr.left - 1 && br.right <= cr.right + 1; })(),
        fillBg: getComputedStyle(fill).backgroundImage.slice(0, 40),
        wallLight: document.body.classList.contains('wall-light'),
        scrim: (() => { const c = getComputedStyle(card, '::after'); return c.content + ' ' + c.height + ' ' + c.backgroundImage.replace(/\s+/g, ' ').slice(0, 90); })(),
        cardRect: (() => { const r = card.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(','); })(),
        checks: {
          singleLine: nameCs.whiteSpace === 'nowrap' && subCs.whiteSpace === 'nowrap',
          timeFmt: /^\\d+:\\d{2} \\/ \\d+:\\d{2}$/.test(time),
          axisAligned: ctlBtns.length > 0 && Math.abs(barMid - ctlMid) < 1,
          widthPct: /^\\d+(\\.\\d+)?%$/.test(width),
          mediaShownExclusive: card.classList.contains('is-active') ? (!cover.hidden !== !neutral.hidden) : true,
        },
        aria: card.getAttribute('aria-label'),
      });
    })()`);
      console.log(`[smoke] ${tag}`, raw);
      return JSON.parse(raw);
    };
    setTimeout(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      try {
        const ignoreOnce = !!process.env.SMOKE_MEDIA_IGNORE_ONCE;
        const stPlaying = await state('playing');
        await capVariants('preview-music-media-playing.png');
        // 进度增量：等待至少一次 1Hz progress，只允许宽度/时间变化，封面与歌名节点必须原样保留
        await js("(() => { window.__mcProbe = { cover: document.querySelector('#music-cover'), name: document.querySelector('#music-name'), time: document.querySelector('#music-time').textContent + (document.querySelector('#music-duration').textContent ? ' / ' + document.querySelector('#music-duration').textContent : ''), width: document.querySelector('#music-progress-fill').style.width }; return true; })()");
        await wait(1250);
        console.log('[smoke] progress-tick', await js(`(() => {
          const p = window.__mcProbe, c = document.querySelector('#music-cover'), n = document.querySelector('#music-name');
          const de = document.querySelector('#music-duration'), t = document.querySelector('#music-time').textContent + (de && de.textContent ? ' / ' + de.textContent : ''), w = document.querySelector('#music-progress-fill').style.width;
          return JSON.stringify({ sameCoverNode: p.cover === c, sameNameNode: p.name === n, timeBefore: p.time, timeAfter: t, widthBefore: p.width, widthAfter: w, changed: p.time !== t && p.width !== w });
        })()`));
        console.log('[smoke] action pause', await js("(() => { document.querySelector('#music-play').click(); return 'clicked'; })()"));
        await wait(350);
        const stOpt = await state('toggle-optimistic'); // 乐观更新：应显示「已暂停」
        if (ignoreOnce) {
          await wait(1600);
          await state('toggle-reconciled'); // 播放器未响应：超时后用主进程真实状态纠正回「播放中」
          console.log('[smoke] media done'); app.quit(); return;
        }
        await capVariants('preview-music-media-paused.png');
        console.log('[smoke] action next', await js("(() => { document.querySelector('#music-next').click(); return 'clicked'; })()"));
        await wait(450);
        const stNext = await state('next'); await capVariants('preview-music-media-next.png');
        console.log('[smoke] action toggle', await js("(() => { document.querySelector('#music-play').click(); return 'clicked'; })()"));
        await wait(450);
        const stToggled = await state('toggled');
        const clipOk = (st) => (!st.nameOverflow || st.nameClip === 'hidden/ellipsis')
          && (!st.subOverflow || st.subClip === 'hidden/ellipsis');
        const baseOk = (st) => st.checks.singleLine && st.checks.timeFmt && st.checks.axisAligned
          && st.checks.widthPct && st.checks.mediaShownExclusive && st.bottomWithin && clipOk(st);
        const checks = {
          playingState: baseOk(stPlaying) && stPlaying.dotShown && stPlaying.dotMode === 'playing'
            && stPlaying.dotBg !== 'rgba(0, 0, 0, 0)' && stPlaying.tagShown === false && stPlaying.tag === '播放中'
            && stPlaying.playMode === 'pause' && stPlaying.playTitle === '暂停' && stPlaying.progressShown === true
            && /^\d+:\d{2}$/.test(stPlaying.durText) && stPlaying.hasLyrics === false,
          pausedState: baseOk(stOpt) && stOpt.dotShown && stOpt.dotMode === 'paused'
            && stOpt.tag === '已暂停' && stOpt.playMode === 'play' && stOpt.durText === stPlaying.durText,
          nextState: baseOk(stNext) && stNext.dotMode === 'playing'
            && stNext.durText !== stPlaying.durText && stNext.checks.timeFmt,
          togglePaused: baseOk(stToggled) && stToggled.dotMode === 'paused'
            && stToggled.tag === '已暂停' && stToggled.playMode === 'play',
        };
        const result = { ...checks, all: Object.values(checks).every(Boolean) };
        console.log('[smoke] media-checks', JSON.stringify(result));
        recordSmokeChecks(result);
        console.log('[smoke] media done'); quitSmoke(app);
      } catch (e) { console.error('[smoke] media failed', e); quitSmoke(app, true); }
    }, 9000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_MUSIC) {
    // 音乐卡回归：长按菜单入口 → 更换音乐应用抽屉（单选）→ 卡片与配置同步（结束后还原配置）
    const before = config.musicApps ?? null;
    const js = (c) => win.webContents.executeJavaScript(c);
    const cap = async (name, rect) => { try { await captureFresh(win, rect || undefined, smokeShotPath(name)); } catch (e) { console.error('[smoke] capture failed', e); } };
    const capCard = async (name) => {
      const r = JSON.parse(await js("(() => { const r=document.querySelector('#home-music').getBoundingClientRect(); return JSON.stringify({x:Math.round(r.left-24),y:Math.round(r.top-24),width:Math.round(r.width+48),height:Math.round(r.height+48)}); })()"));
      await cap(name, r);
    };
    const state = async (tag) => console.log(`[smoke] ${tag}`, await js(`(async () => {
      const cfg = await window.desktop.getConfig();
      const ico = document.querySelector('#music-app-icon');
      const icoShown = !!ico && !ico.hidden;
      const tagEl = document.querySelector('#music-tag');
      return JSON.stringify({
        tag: tagEl.textContent, tagShown: getComputedStyle(tagEl).display !== 'none',
        tagColor: getComputedStyle(tagEl).color, tagBg: getComputedStyle(tagEl).backgroundColor,
        name: document.querySelector('#music-name').textContent,
        sub: document.querySelector('#music-sub').textContent,
        aria: document.querySelector('#home-music').getAttribute('aria-label'),
        ico: icoShown ? Math.round(ico.getBoundingClientRect().width) : 0,
        recordShown: !document.querySelector('#music-record').hidden,
        noteShown: !document.querySelector('#music-record-note').hidden,
        coverShown: !document.querySelector('#music-cover').hidden,
        openLabel: document.querySelector('.mc-play-label')?.textContent || '',
        collapse: getComputedStyle(document.querySelector('#music-art')).display,
        autoRow: !!document.querySelector('#drawer-grid .drawer-auto'),
        autoPicked: !!document.querySelector('#drawer-grid .drawer-auto.is-picked'),
        autoSub: document.querySelector('#drawer-grid .drawer-auto-sub')?.textContent || '',
        toast: document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').textContent,
        menu: [...document.querySelectorAll('#ctx-menu .menu-item')].map(e => e.textContent),
        drawer: !document.querySelector('#drawer').hidden,
        drawerTitle: document.querySelector('#drawer-title').textContent,
        picked: [...document.querySelectorAll('#drawer-grid .drawer-app.is-picked')].map(e => e.dataset.name),
        musicApps: cfg.musicApps || null,
        musicW: document.querySelector('#home-music').offsetWidth,
        musicH: document.querySelector('#home-music').offsetHeight,
        videoW: (document.querySelector('#home-video') || { offsetWidth: 0 }).offsetWidth,
        videoH: (document.querySelector('#home-video') || { offsetHeight: 0 }).offsetHeight,
        videoCols: (() => { const g = document.querySelector('#home-video .hf-grid'); return g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : 0; })(),
        videoRows: (() => { const g = document.querySelector('#home-video .hf-grid'); return g ? getComputedStyle(g).gridTemplateRows.split(' ').filter(Boolean).length : 0; })(),
        videoClass: document.querySelector('#home-video')?.className || '',
        folderClass: document.querySelector('#home-folder')?.className || '',
        musicClass: document.querySelector('#home-music').className,
        order: [...document.querySelector('#home-row').children].map(e => e.id).join(','),
        hasLyrics: document.querySelector('#home-music').classList.contains('has-lyrics'),
        videoAfter: (() => { const c = document.querySelector('#home-video'); return c ? getComputedStyle(c, '::after').content : 'none'; })(),
        musicAfter: getComputedStyle(document.querySelector('#home-music'), '::after').content,
        hfVideoTitle: document.querySelector('#home-video .hf-title')?.textContent || '',
        hfVideoCount: document.querySelector('#home-video .hf-count')?.textContent || '',
        videoIcon: (() => { const t = document.querySelector('#home-video .tile'); return t ? t.offsetWidth : 0; })(),
        hfHeads: document.querySelectorAll('#home-row .hf-head').length,
        gridCols: (() => { const r = document.querySelector('#home-row'); return getComputedStyle(r).gridTemplateColumns.split(' ').filter(Boolean).length; })(),
        homeCards: [...document.querySelectorAll('#home-row > *')].map(e => e.dataset.cardType || '').join(','),
        dockHistCount: document.querySelectorAll('#dock-recent [data-path]').length,
      });
    })()`));
    setTimeout(async () => { await state('initial'); await capCard('preview-music-card.png'); }, 9000);
    setTimeout(() => js(`(() => {
      const el = document.querySelector('#home-music'); const r = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      return 'menu';
    })()`), 9400);
    setTimeout(async () => { await state('menu'); }, 9700);
    setTimeout(() => js(`(() => {
      const b = [...document.querySelectorAll('#ctx-menu .menu-item')].find(x => x.textContent.includes('更换音乐应用'));
      if (!b) return 'no-item'; b.click(); return 'open-picker';
    })()`), 10000);
    setTimeout(async () => { await state('picker'); await cap('preview-music-picker.png'); }, 10400);
    setTimeout(() => js(`(() => {
      const t = [...document.querySelectorAll('#drawer-grid .drawer-app:not(.is-picked)')];
      const el = t.find(x => !x.dataset.name.includes('音乐')) || t[0];
      if (!el) return 'no-other-app'; el.click(); return 'pick:' + el.dataset.name;
    })()`), 10800);
    // 后续步骤串行执行：截图/渲染是异步的，固定时间点容易互相踩踏
    setTimeout(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await state('after-pick'); await capCard('preview-music-card-picked.png');
      await js(`(() => { document.querySelector('#home-music').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 600, clientY: 600 })); return 'menu'; })()`);
      await wait(300);
      await cap('preview-music-menu.png');
      await js(`(() => {
        const b = [...document.querySelectorAll('#ctx-menu .menu-item')].find(x => x.textContent.includes('更换音乐应用'));
        if (!b) return 'no-item'; b.click(); return 'open-picker'; })()`);
      await wait(300);
      await state('picker-explicit'); await cap('preview-music-picker.png');
      // 再次点击当前已选应用：不应重复写配置或弹“已切换”提示
      console.log('[smoke] action', await js(`(() => {
        const el = document.querySelector('#drawer-grid .drawer-app.is-picked'); if (!el) return 'no-picked';
        el.click(); return 'reclick:' + el.dataset.name; })()`));
      await wait(250);
      await state('reclick-same');
      // 点击「自动匹配」行 → 清空 musicApps，回到自动匹配
      console.log('[smoke] action', await js(`(() => {
        const el = document.querySelector('#drawer-grid .drawer-auto'); if (!el) return 'no-auto';
        el.click(); return 'auto'; })()`));
      await wait(350);
      await state('after-auto'); await capCard('preview-music-card-auto.png');
      if (before) config.musicApps = before; else delete config.musicApps;
      saveConfig(config);
      console.log('[smoke] music done'); app.quit();
    }, 11400);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_LAYOUT) {
    // bento 布局回归：卡片注册表 → homeLayout 持久化 / 删除文件夹卡收拢列数 / 恢复默认布局
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const cfgPath = path.join(app.getPath('userData'), 'config.json');
    const readLayout = () => { try { return JSON.parse(fs.readFileSync(cfgPath, 'utf8')).homeLayout || null; } catch { return null; } };
    // 渲染层空引用（卡片被移出 DOM 后仍取属性）曾让「删除音乐卡」不可恢复：这里把这类报错纳入断言
    const nullTypeErrors = [];
    win.webContents.on('console-message', (_e, level, message) => {
      if (level >= 3 && /TypeError|Cannot read properties of null/.test(message)) nullTypeErrors.push(String(message).slice(0, 160));
    });
    const snap = async () => JSON.parse(await js(`(() => {
      const q = (s) => document.querySelector(s), row = q('#home-row');
      const video = q('#home-video'), folder = q('#home-folder');
      return JSON.stringify({
        order: [...row.children].map(e => e.id).join(','),
        types: [...row.children].map(e => e.dataset.cardType || '').join(','),
        cols: getComputedStyle(row).gridTemplateColumns.split(' ').filter(Boolean).length,
        heads: document.querySelectorAll('#home-row .hf-head, #home-row .hf-title, #home-row .hf-count').length,
        videoCols: video ? getComputedStyle(video.querySelector('.hf-grid')).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
        musicW: q('#home-music') ? q('#home-music').offsetWidth : 0,
      });
    })()`));
    setTimeout(async () => {
      try {
        await wait(500);
        const s0 = await snap(), c0 = readLayout();
        // 删除「常用」文件夹卡（右键 → 删除卡片）
        await js("(() => { document.querySelector('#home-folder').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: innerWidth / 2, clientY: innerHeight / 2 })); return true; })()");
        await wait(350);
        const menu = JSON.parse(await js("JSON.stringify({ items: [...document.querySelectorAll('#ctx-menu .menu-item')].map(e => e.textContent), open: !!document.querySelector('#ctx-menu') })"));
        await js("(() => { const b = [...document.querySelectorAll('#ctx-menu .menu-item')].find(e => e.textContent.includes('删除卡片')); if (b) b.click(); return !!b; })()");
        await wait(700);
        const s1 = await snap(), c1 = readLayout();
        // 恢复默认布局（设置面板「恢复全部」同一入口）
        await js("(() => { document.querySelector('#set-restore-cards').click(); return true; })()");
        await wait(700);
        const s2 = await snap(), c2 = readLayout();
        // 回归：删除「音乐卡」→ 恢复默认布局必须把卡片找回来（单例节点曾因移出 DOM 后无法取回而失效）
        await js("(() => { const el = document.querySelector('#home-music'); if (!el) return 'no-card'; el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: innerWidth / 2, clientY: innerHeight / 2 })); return 'menu'; })()");
        await wait(350);
        const musicMenu = JSON.parse(await js("JSON.stringify({ items: [...document.querySelectorAll('#ctx-menu .menu-item')].map(e => e.textContent), open: !!document.querySelector('#ctx-menu') })"));
        await js("(() => { const b = [...document.querySelectorAll('#ctx-menu .menu-item')].find(e => e.textContent.includes('删除卡片')); if (b) b.click(); return !!b; })()");
        await wait(700);
        const s3 = await snap(), c3 = readLayout();
        await js("(() => { document.querySelector('#set-restore-cards').click(); return true; })()");
        await wait(700);
        const s4 = await snap(), c4 = readLayout();
        const dotsAfter = await js("document.querySelectorAll('#scene-bar .scene-dot').length");
        const checks = {
          initial: s0.order === 'home-music,home-video,home-folder' && s0.cols === 4 && s0.videoCols === 3 && s0.musicW === 570 && s0.heads === 0 && Array.isArray(c0) && c0.length === 3,
          menuRemoved: menu.open && menu.items.some(t => t.includes('删除卡片')),
          removed: s1.order === 'home-music,home-video' && s1.cols === 3 && Array.isArray(c1) && c1.length === 2,
          restored: s2.order === 'home-music,home-video,home-folder' && s2.cols === 4 && s2.videoCols === 3 && Array.isArray(c2) && c2.length === 3,
          musicMenuRemoved: musicMenu.open && musicMenu.items.some(t => t.includes('删除卡片')),
          musicRemoved: s3.order === 'home-video,home-folder' && s3.musicW === 0 && Array.isArray(c3) && c3.length === 2,
          musicRestored: s4.order === 'home-music,home-video,home-folder' && s4.musicW === 570 && s4.cols === 4 && Array.isArray(c4) && c4.length === 3,
          pageBarAlive: dotsAfter >= 1,
          noNullTypeErrors: nullTypeErrors.length === 0,
        };
        const failed = Object.keys(checks).filter(k => !checks[k]);
        console.log('[smoke] layout-state', JSON.stringify({ s0, c0: c0 && c0.map(c => c.id), s1, c1: c1 && c1.map(c => c.id), s2, c2: c2 && c2.map(c => c.id), s3, c3: c3 && c3.map(c => c.id), s4, c4: c4 && c4.map(c => c.id), menuItems: menu.items.length, dotsAfter, nullTypeErrors }));
        const result = { ...checks, all: failed.length === 0, failed };
        console.log('[smoke] layout-checks', JSON.stringify(result));
        recordSmokeChecks(result);
        console.log('[smoke] layout done');
        quitSmoke(app);
      } catch (e) { console.error('[smoke] layout failed', e); quitSmoke(app, true); }
    }, 2600);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_SETTINGS) {
    // 设置面板信息架构与交互回归：三分类重排 / 文案无孤字 / 行高统一 / 焦点环 / 整行开关 / 重置与恢复布局职责独立
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const failed = [];
    const expect = (name, ok, detail) => { if (!ok) failed.push(detail === undefined ? name : { name, detail }); };
    const getCfg = async () => JSON.parse(await js(`window.desktop.getConfig().then(c => JSON.stringify({
      glass: !!c.glass, glow: !!c.glow, wallpaper: c.wallpaper || '', pages: c.pages || [],
      homeLayout: c.homeLayout, removedCards: c.removedCards || [], showTimeWeather: c.showTimeWeather,
    }))`));
    const setS = async (k, v) => {
      await js(`window.desktop.setSetting(${JSON.stringify(k)}, ${JSON.stringify(v)}); true`);
      await wait(260);
    };
    const realClick = async (sel) => {
      const raw = await js(`(() => {
        const el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return '';
        const r = el.getBoundingClientRect();
        return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
      })()`);
      if (!raw) throw new Error('click target missing: ' + sel);
      const p = JSON.parse(raw);
      win.webContents.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
      win.webContents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await wait(360);
    };
    const mouseSwitch = async (cat) => {
      await js(`(() => {
        const b = document.querySelector('.set-nav-item[data-cat=' + ${JSON.stringify(JSON.stringify(cat))} + ']');
        b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
        return true;
      })()`);
      await wait(220);
    };
    const measure = async (cat) => JSON.parse(await js(`(() => {
      const page = document.querySelector('.set-page[data-cat=' + ${JSON.stringify(JSON.stringify(cat))} + ']');
      const lineStats = (el) => {
        const node = [...el.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
        if (!node) return { text: '', lines: 0, lastChars: 0 };
        const text = node.textContent;
        const range = document.createRange();
        const lines = [];
        for (let i = 0; i < text.length; i++) {
          if (text.charCodeAt(i) <= 32) continue;
          range.setStart(node, i); range.setEnd(node, i + 1);
          const rc = range.getBoundingClientRect();
          if (!rc.width && !rc.height) continue;
          const top = Math.round(rc.top * 2) / 2;
          const last = lines[lines.length - 1];
          if (!last || Math.abs(last.top - top) > 2) lines.push({ top, n: 0 });
          lines[lines.length - 1].n++;
        }
        return { text, lines: lines.length, lastChars: lines.length ? lines[lines.length - 1].n : 0 };
      };
      const rows = [...page.querySelectorAll('.set-row')].map((row) => {
        const labelEl = row.querySelector('.set-label');
        const descEl = row.querySelector('.set-desc');
        const ctrl = row.querySelector('.set-ctrl');
        const rr = row.getBoundingClientRect(), cr = ctrl.getBoundingClientRect();
        return {
          label: labelEl.textContent.trim(),
          labelStats: lineStats(labelEl),
          descStats: lineStats(descEl),
          rowH: Math.round(rr.height * 10) / 10,
          ctrlH: Math.round(cr.height * 10) / 10,
          rowOverflow: row.scrollWidth > row.clientWidth + 1,
          descOverflow: descEl.scrollWidth > descEl.clientWidth + 1,
          ctrlInside: cr.right <= rr.right + 0.6 && cr.left >= rr.left - 0.6,
          ctrlMinW: parseFloat(getComputedStyle(ctrl).minWidth) || 0,
        };
      });
      const foot = document.querySelector('#settings-foot');
      const rowsEl = page.querySelector('.set-rows');
      return JSON.stringify({
        rows,
        pageScroll: rowsEl.scrollHeight > rowsEl.clientHeight + 1,
        panelH: Math.round(document.querySelector('#settings-panel').getBoundingClientRect().height),
        foot: { text: foot.textContent.trim(), overflow: foot.scrollWidth > foot.clientWidth + 1 },
      });
    })()`));

    setTimeout(async () => {
      try {
        const cfgOrig = await getCfg();
        // 打开设置（控制中心入口 → 默认外观页）
        await js("document.querySelector('#cc-app-settings').click(); true");
        await wait(800);

        // ① 结构：三分类名称 / 行数分布 / 无页头 / 原控件 ID 全部保留 / 页脚单行
        const structure = JSON.parse(await js(`(() => {
          const nav = [...document.querySelectorAll('.set-nav-item')].map(b => ({ cat: b.dataset.cat, label: b.textContent.trim(), active: b.classList.contains('is-active') }));
          const pages = [...document.querySelectorAll('.set-page')].map(p => ({ cat: p.dataset.cat, hidden: p.hidden, rows: p.querySelectorAll('.set-row').length }));
          const ids = ['set-thumb','set-pick-wall','set-default-wall','set-glass','set-glow','set-organize','set-restore-cards','set-autostart','set-fullscreen','set-show-desktop','set-win-settings','set-win-network','set-win-bt','set-lyrics','set-show-weather','set-reset','set-check-update','set-quit'];
          const foot = document.querySelector('#settings-foot');
          return JSON.stringify({
            nav, pages,
            heads: document.querySelectorAll('.set-page-head, .set-page-title, .set-page-sub').length,
            missingIds: ids.filter(id => !document.getElementById(id)),
            footText: foot ? foot.textContent.trim() : '',
            footOverflow: foot ? foot.scrollWidth > foot.clientWidth + 1 : true,
            resetLabel: document.querySelector('#set-reset').closest('.set-row').querySelector('.set-label').textContent.trim(),
          });
        })()`));
        console.log('[smoke-settings] structure', JSON.stringify(structure));
        const expectNav = JSON.stringify(['外观', '桌面', '系统与隐私']);
        const expectCats = { appearance: 3, desktop: 4, system: 7 };
        expect('navLabels', JSON.stringify(structure.nav.map(x => x.label)) === expectNav, structure.nav);
        expect('navCats', JSON.stringify(structure.nav.map(x => x.cat)) === JSON.stringify(['appearance', 'desktop', 'system']), structure.nav);
        expect('navDefaultActive', structure.nav[0].active === true && structure.nav[1].active === false && structure.nav[2].active === false, structure.nav);
        expect('pageRows', structure.pages.length === 3 && structure.pages.every(p => expectCats[p.cat] === p.rows), structure.pages);
        expect('noPageHead', structure.heads === 0, structure.heads);
        expect('controlIdsKept', structure.missingIds.length === 0, structure.missingIds);
        expect('footSingleLine', structure.footText === 'v' + pkgVersion && structure.footOverflow === false, structure.footText);
        expect('resetRenamed', structure.resetLabel === '重置外观设置', structure.resetLabel);

        // ② 三页布局：文案单行/无孤字、不溢出、控件列对齐、行高统一
        const layouts = {};
        for (const cat of ['appearance', 'desktop', 'system']) {
          await mouseSwitch(cat);
          const m = await measure(cat);
          layouts[cat] = m;
          console.log('[smoke-settings] layout-' + cat, JSON.stringify({
            panelH: m.panelH, pageScroll: m.pageScroll,
            rows: m.rows.map(r => ({ label: r.label, rowH: r.rowH, ctrlH: r.ctrlH, descLines: r.descStats.lines, descLast: r.descStats.lastChars, labelLines: r.labelStats.lines })),
          }));
          expect('rows-' + cat, m.rows.length === expectCats[cat], m.rows.length);
          for (const r of m.rows) {
            expect('labelSingle-' + cat + '-' + r.label, r.labelStats.lines === 1, r.labelStats);
            expect('descSingleLine-' + cat + '-' + r.label, r.descStats.lines === 1 && r.descStats.lastChars >= 2, r.descStats);
            expect('descNoOverflow-' + cat + '-' + r.label, r.descOverflow === false, r.descStats);
            expect('rowNoOverflow-' + cat + '-' + r.label, r.rowOverflow === false && r.ctrlInside === true, { rowOverflow: r.rowOverflow, ctrlInside: r.ctrlInside });
            expect('ctrlColumn-' + cat + '-' + r.label, Math.abs(r.ctrlMinW - 240) < 0.5, r.ctrlMinW);
          }
          // 同等文案行数的行必须同高（±2px）
          for (const n of [1, 2]) {
            const hs = m.rows.filter(r => r.descStats.lines === n).map(r => r.rowH);
            if (hs.length > 1) {
              const spread = Math.max(...hs) - Math.min(...hs);
              expect('rowHeightUniform-' + cat + '-lines' + n, spread <= 2, { heights: hs, spread });
            }
          }
        }
        const heightSummary = {};
        for (const k of Object.keys(layouts)) {
          heightSummary[k] = { panelH: layouts[k].panelH, scroll: layouts[k].pageScroll, heights: layouts[k].rows.map(r => r.rowH) };
        }
        console.log('[smoke-settings] heights', JSON.stringify(heightSummary));

        // ③ 整行开关：真实鼠标逐一点击 开关本体 / 文字 / 说明区域，每次只翻转一次且配置跟随
        await setS('glass', false);
        await mouseSwitch('appearance');
        const toggleSeq = [];
        const rowDescSel = '.set-page[data-cat="appearance"] .set-row:nth-child(2)';
        for (const [name, sel] of [
          ['switch-body', '#set-glass'],
          ['label-text', rowDescSel + ' .set-label'],
          ['desc-text', rowDescSel + ' .set-desc'],
        ]) {
          const before = JSON.parse(await js("JSON.stringify({ checked: document.querySelector('#set-glass').checked })")).checked;
          await realClick(sel);
          const after = JSON.parse(await js("JSON.stringify({ checked: document.querySelector('#set-glass').checked })")).checked;
          const cfg = await getCfg();
          toggleSeq.push({ name, before, after, cfgGlass: cfg.glass });
        }
        console.log('[smoke-settings] toggles', JSON.stringify(toggleSeq));
        expect('toggleSwitchBody', toggleSeq[0].before === false && toggleSeq[0].after === true && toggleSeq[0].cfgGlass === true, toggleSeq[0]);
        expect('toggleLabelOnce', toggleSeq[1].before === true && toggleSeq[1].after === false && toggleSeq[1].cfgGlass === false, toggleSeq[1]);
        expect('toggleDescOnce', toggleSeq[2].before === false && toggleSeq[2].after === true && toggleSeq[2].cfgGlass === true, toggleSeq[2]);

        // ④ 焦点环与切页焦点：鼠标切页焦点留在标签；方向键在导航内移动有环；键盘确认后进入新页首控件并带环
        await mouseSwitch('appearance');
        const mouseFocus = JSON.parse(await js("JSON.stringify({ cls: String(document.activeElement.className || ''), id: document.activeElement.id || '', isNav: !!document.activeElement.closest('.set-nav-item') })"));
        expect('mouseSwitchKeepsTabFocus', mouseFocus.isNav === true, mouseFocus);
        await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); true");
        await wait(120);
        const navFocus = JSON.parse(await js(`(() => {
          const a = document.activeElement, cs = getComputedStyle(a);
          const act = document.querySelector('.set-nav-item.is-active');
          return JSON.stringify({
            isNav: !!a.closest('.set-nav-item'), cat: a.dataset ? a.dataset.cat : '', ring: a.classList.contains('tv-focus'),
            shadow: cs.boxShadow, focusedBg: cs.backgroundColor,
            activeBg: act ? getComputedStyle(act).backgroundColor : '', activeCat: act ? act.dataset.cat : '',
          });
        })()`));
        console.log('[smoke-settings] nav-focus', JSON.stringify(navFocus));
        expect('navArrowFocusVisible', navFocus.isNav === true && navFocus.ring === true && /rgb/.test(navFocus.shadow) && navFocus.shadow !== 'none', navFocus);
        expect('navFocusDiffersFromActive', navFocus.cat !== navFocus.activeCat && navFocus.focusedBg !== navFocus.activeBg, navFocus);
        // 键盘/遥控确认（click() 的 detail 为 0）：切到桌面页并把焦点落到首控件
        await js("document.activeElement.click(); true");
        await wait(320);
        const kbFocus = JSON.parse(await js(`(() => {
          const a = document.activeElement, cs = getComputedStyle(a);
          return JSON.stringify({
            id: a.id || '', ring: a.classList.contains('tv-focus'), shadow: cs.boxShadow,
            activeCat: document.querySelector('.set-nav-item.is-active').dataset.cat,
            desktopShown: !document.querySelector('.set-page[data-cat="desktop"]').hidden,
            appearanceHidden: document.querySelector('.set-page[data-cat="appearance"]').hidden,
          });
        })()`));
        console.log('[smoke-settings] keyboard-focus', JSON.stringify(kbFocus));
        expect('keyboardSwitchFocusFirst', kbFocus.id === 'set-organize' && kbFocus.activeCat === 'desktop' && kbFocus.desktopShown === true && kbFocus.appearanceHidden === true, kbFocus);
        expect('buttonFocusRing', kbFocus.ring === true && /rgb/.test(kbFocus.shadow) && kbFocus.shadow !== 'none', kbFocus);
        const switchRing = JSON.parse(await js(`(() => {
          const input = document.querySelector('#set-glass');
          input.focus(); input.classList.add('tv-focus');
          const shadow = getComputedStyle(input.nextElementSibling).boxShadow;
          input.classList.remove('tv-focus'); input.blur();
          return JSON.stringify({ shadow });
        })()`));
        console.log('[smoke-settings] switch-ring', JSON.stringify(switchRing));
        expect('switchFocusRing', /rgb/.test(switchRing.shadow) && switchRing.shadow !== 'none', switchRing);

        // ⑤ 重置与恢复首页布局职责独立，且不丢壁纸 / 拓展页 / 用户配置
        const origHome = JSON.parse(JSON.stringify(cfgOrig.homeLayout));
        await setS('glass', true);
        await setS('glow', false);
        await setS('removedCards', ['music']);
        await setS('showTimeWeather', false);
        await setS('homeLayout', [{ id: 'music', type: 'music', span: 2 }]);
        await wait(350);
        const prepared = await getCfg();
        await js("document.querySelector('#set-reset').click(); true");
        await wait(380);
        const confirmMenu = JSON.parse(await js(`(() => {
          const m = document.querySelector('#ctx-menu');
          if (!m) return 'null';
          const t = m.querySelector('.menu-title'), d = m.querySelector('.menu-desc');
          return JSON.stringify({ title: t ? t.textContent : '', desc: d ? d.textContent : '', btns: [...m.querySelectorAll('.menu-item')].map(b => b.textContent.trim()) });
        })()`));
        await js("(() => { const b = document.querySelector('#ctx-menu .menu-item'); if (b) b.click(); return true; })()");
        await wait(650);
        const afterReset = await getCfg();
        const resetUI = JSON.parse(await js("JSON.stringify({ glass: document.querySelector('#set-glass').checked, glow: document.querySelector('#set-glow').checked })"));
        console.log('[smoke-settings] reset', JSON.stringify({ confirmMenu, afterReset: { glass: afterReset.glass, glow: afterReset.glow, layoutLen: (afterReset.homeLayout || []).length, removedCards: afterReset.removedCards, showTW: afterReset.showTimeWeather }, resetUI }));
        expect('resetConfirmCopy', confirmMenu.title === '重置外观设置' && confirmMenu.desc.indexOf('不影响壁纸与首页布局') >= 0 && confirmMenu.btns[0] === '重置', confirmMenu);
        expect('resetOnlyAppearance', afterReset.glass === false && afterReset.glow === true && resetUI.glass === false && resetUI.glow === true, { afterReset, resetUI });
        expect('resetKeepsLayout', JSON.stringify(afterReset.homeLayout) === JSON.stringify(prepared.homeLayout) && JSON.stringify(afterReset.removedCards) === JSON.stringify(['music']) && afterReset.showTimeWeather === false, afterReset);
        expect('resetKeepsUserContent', afterReset.wallpaper === prepared.wallpaper && JSON.stringify(afterReset.pages) === JSON.stringify(prepared.pages), { wallpaper: afterReset.wallpaper });
        await js("document.querySelector('#set-restore-cards').click(); true");
        await wait(700);
        const afterRestore = await getCfg();
        const expectDefault = [
          { id: 'music', type: 'music', span: 2 },
          { id: 'video', type: 'folder', span: 1, title: '影视', zone: 'video', cols: 3 },
          { id: 'folder', type: 'folder', span: 1, title: '常用', zone: 'folder', cols: 3 },
        ];
        console.log('[smoke-settings] restore', JSON.stringify({ layout: afterRestore.homeLayout, removedCards: afterRestore.removedCards, showTW: afterRestore.showTimeWeather, glass: afterRestore.glass, glow: afterRestore.glow }));
        expect('restoreDefaultLayout', JSON.stringify(afterRestore.homeLayout) === JSON.stringify(expectDefault), afterRestore.homeLayout);
        expect('restoreRemovedAndWeather', JSON.stringify(afterRestore.removedCards) === '[]' && afterRestore.showTimeWeather === true, afterRestore);
        expect('restoreKeepsUserContent', afterRestore.wallpaper === prepared.wallpaper && JSON.stringify(afterRestore.pages) === JSON.stringify(prepared.pages) && afterRestore.glass === false && afterRestore.glow === true, afterRestore);

        // ⑥ 检查更新：SMOKE_TEST 下走 mock，不触外网；按钮反馈与 toast 文案正确
        await mouseSwitch('system');
        await js("document.querySelector('#set-check-update').click(); true");
        await wait(400);
        const updateUI = JSON.parse(await js(`(() => {
          const b = document.querySelector('#set-check-update'), t = document.querySelector('#toast');
          return JSON.stringify({ label: b.textContent.trim(), disabled: b.disabled, toast: t.textContent.trim(), toastShown: !t.hidden });
        })()`));
        console.log('[smoke-settings] update', JSON.stringify(updateUI));
        expect('updateCheckFeedback', updateUI.label === '已是最新' && updateUI.disabled === false && updateUI.toast.indexOf('当前已是最新版本') === 0, updateUI);

        // 还原配置
        await setS('glass', cfgOrig.glass);
        await setS('glow', cfgOrig.glow);
        await setS('removedCards', Array.isArray(cfgOrig.removedCards) ? cfgOrig.removedCards : []);
        await setS('showTimeWeather', cfgOrig.showTimeWeather !== false);
        if (Array.isArray(origHome)) await setS('homeLayout', origHome);
        await js("document.querySelector('#settings-close').click(); true");
        await wait(200);

        const checks = {
          navLabels: structure.nav.map(x => x.label).join('/'),
          rows: structure.pages.map(p => p.cat + ':' + p.rows).join(','),
          panelHeights: Object.fromEntries(Object.entries(layouts).map(([k, m]) => [k, m.panelH])),
          toggleSeq: toggleSeq.map(t => t.name + ':' + t.before + '->' + t.after + '/' + t.cfgGlass),
          keyboardFocus: kbFocus.id,
          resetLayoutKept: JSON.stringify(afterReset.homeLayout) === JSON.stringify(prepared.homeLayout),
          restoreLayoutCount: (afterRestore.homeLayout || []).length,
          all: failed.length === 0,
          failed,
        };
        console.log('[smoke-settings] checks', JSON.stringify(checks));
        recordSmokeChecks(checks);
        console.log('[smoke-settings] done');
        quitSmoke(app);
      } catch (e) { console.error('[smoke-settings] failed', e); quitSmoke(app, true); }
    }, 3200);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_PANELS) {
    // 弹层截图回归：控制中心 → 桌面设置 → 全局搜索（空/结果）→ 全部应用抽屉 → 右键菜单
    // 可选 SMOKE_TAG 前缀用于多壁纸对照；强制 glass=true 观察统一磨砂玻璃；结束恢复原设置
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const tag = process.env.SMOKE_TAG || 'panels';
    const cap = async (name) => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(smokeShotPath(`preview-${tag}-${name}.png`), img.toPNG()); } catch (e) { console.error('[smoke] capture failed', e); } };
    const probe = async (tag2) => {
      const out = await js(`(() => {
        const g = (s, p) => { const e = document.querySelector(s); return e ? getComputedStyle(e)[p] : 'no-el'; };
        return JSON.stringify({ label: g('#settings-panel .set-label', 'color'), desc: g('#settings-panel .set-desc', 'color'), drawerText: g('#drawer-panel', 'color'), searchText: g('#search-panel', 'color'), controlText: g('#control-pop', 'color'), ccTile: g('.cc-tile', 'backgroundColor'), setBtn: g('.set-btn', 'backgroundColor'), searchQuick: g('.search-quick', 'backgroundColor'), wallLight: document.body.classList.contains('wall-light') });
      })()`);
      console.log(`[smoke-panels] ${tag2}`, out);
    };
    setTimeout(async () => {
      try {
        await js("window.desktop.setSetting('glass', true); true");
        await wait(900);
        await probe('home'); await cap('home');
        // 新建拓展页并加 10 个应用，截统一玻璃下的拓展面板，再回首页
        await js("document.querySelector('#scene-add').click(); true"); await wait(650);
        await js("document.querySelector('#ext-add-btn').click(); true"); await wait(450);
        await js("(() => { for (const b of [...document.querySelectorAll('#drawer-grid .drawer-app')].slice(0, 10)) b.click(); return true; })()"); await wait(500);
        await js("document.querySelector('#drawer-close').click(); true"); await wait(450);
        await cap('ext');
        await js("document.querySelectorAll('#scene-bar .scene-dot')[0].click(); true"); await wait(450);
        await js("document.querySelector('#btn-control').click(); true"); await wait(450);
        await probe('control'); await cap('control');
        await js("document.querySelector('#cc-app-settings').click(); true"); await wait(500);
        await probe('settings'); await cap('settings');
        await js("document.querySelector('#settings-close').click(); true"); await wait(300);
        await js("document.querySelector('#btn-search').click(); true"); await wait(450);
        await probe('search-empty'); await cap('search-empty');
        await js("(() => { const i = document.querySelector('#search-input'); i.value = '设置'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()"); await wait(450);
        await probe('search-results'); await cap('search-results');
        await js("document.querySelector('#search-close').click(); true"); await wait(300);
        await js("document.querySelector('.dock-all').click(); true"); await wait(500);
        await probe('drawer'); await cap('drawer');
        await js("document.querySelector('#drawer-close').click(); true"); await wait(300);
        await js("(() => { const el = document.querySelector('#home-music'); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); return true; })()"); await wait(350);
        await probe('menu'); await cap('menu');
        await js("document.body.click(); true");
        await js("window.desktop.setSetting('glass', false); true");
        console.log('[smoke-panels] done');
        app.quit();
      } catch (e) { console.error('[smoke] panels failed', e); app.quit(); }
    }, 3200);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_GLASS) {
    // 全局玻璃材质回归：glass=false（清透）→ true（磨砂）→ false；
    // 校验所有玻璃面统一材质参数（rgba(250,250,248,.26) / 白 .46 描边 / 双层 inset 高光 / 24px 圆角）且只有开关打开时统一 blur(28px)/1.2
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const cap = async (name) => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(smokeShotPath(name), img.toPNG()); } catch (e) { console.error('[smoke] capture failed', e); } };
    const state = async (tag) => {
      const j = JSON.parse(await js(`(async () => {
        const pv = (s) => {
          const e = document.querySelector(s); if (!e) return null; const c = getComputedStyle(e);
          const before = getComputedStyle(e, '::before');
          const filter = s === '#hero' ? (before.backdropFilter !== 'none' ? before.backdropFilter : before.filter) : c.backdropFilter;
          return { filter, bg: c.backgroundColor, bw: c.borderTopWidth, bc: c.borderTopColor, r: c.borderTopLeftRadius, sh: c.boxShadow };
        };
        const cfg = await window.desktop.getSettings();
        const out = { cfgGlass: cfg.glass, bodyCls: document.body.className };
        for (const [k, s] of Object.entries(${JSON.stringify(GLASS_SEL)})) out[k] = pv(s);
        const hero = document.querySelector('#hero');
        const heroCs = getComputedStyle(hero);
        const heroBefore = getComputedStyle(hero, '::before');
        out.heroLayer = {
          elFilter: heroCs.backdropFilter, beforeBackdrop: heroBefore.backdropFilter,
          beforeFilter: heroBefore.filter, isolation: heroCs.isolation,
          bgImage: document.body.classList.contains('hero-bg-image'),
        };
        return JSON.stringify(out);
      })()`));
      console.log(`[smoke-glass] ${tag}`, JSON.stringify(j));
      return j;
    };
    // #ctx-menu 是动态创建的，单独开一次空白菜单验证它也跟随开关与统一材质
    const probeCtx = async () => {
      await js("document.querySelector('#ctx-menu')?.remove(); document.querySelector('#wallpaper').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:300,clientY:600})); true");
      await wait(220);
      const raw = await js(`(() => { const e=document.querySelector('#ctx-menu'); if(!e) return 'null'; const c=getComputedStyle(e); return JSON.stringify({ bg:c.backgroundColor, bw:c.borderTopWidth, bc:c.borderTopColor, r:c.borderTopLeftRadius, sh:c.boxShadow, filter:c.backdropFilter }); })()`);
      await js("document.body.click(); true");
      await wait(120);
      return raw === 'null' ? null : JSON.parse(raw);
    };
    // 帧率探针：毛玻璃开启后多出 ~12 层 backdrop-filter，这里量一下实际掉帧
    const fps = async () => JSON.parse(await js(`new Promise((res) => {
      let n = 0; const t0 = performance.now();
      const tick = () => { if (++n < 60) requestAnimationFrame(tick); else { const ms = performance.now() - t0; res(JSON.stringify({ frames: n, ms: Math.round(ms), fps: Math.round(n / (ms / 1000)) })); } };
      requestAnimationFrame(tick);
    })`));
    // 入场关键帧回归：玻璃面（场景 / 卡片 / 弹层面板 / 整理条）入场只能动 transform，不能动 opacity——
    // 祖先或自身 opacity < 1 在 Chromium 里会成为 backdrop root，backdrop-filter 取不到背后的壁纸，
    // 左右滑动 / 弹层入场整段动画玻璃都没有模糊，动画结束才突然补上。
    const ENTRY_KF = ['scene-in', 'card-in', 'dialog-up', 'dialog-pop', 'pop-top', 'menu-in', 'ob-in'];
    const entryKeyframes = async () => JSON.parse(await js(`(() => {
      const want = ${JSON.stringify(ENTRY_KF)};
      const out = {};
      for (const ss of document.styleSheets) {
        let rules; try { rules = ss.cssRules; } catch { continue; }
        const walk = (list) => { for (const r of list) {
          if (r.type === CSSRule.KEYFRAMES_RULE && want.includes(r.name)) out[r.name] = [...r.cssRules].map(k => k.style.cssText).join(';');
          else if (r.cssRules) walk(r.cssRules);
        } };
        walk(rules);
      }
      return JSON.stringify(out);
    })()`));
    setTimeout(async () => {
      try {
        const s0 = await state('clear');
        const c0 = await probeCtx();
        const f0 = await fps();
        const kf = await entryKeyframes();
        await cap('preview-glass-clear.png');
        await js("window.desktop.setSetting('glass', true); true");
        await wait(650);
        const s1 = await state('blur');
        const c1 = await probeCtx();
        const f1 = await fps();
        await cap('preview-glass-blur.png');
        await js("window.desktop.setSetting('glass', false); true");
        await wait(500);
        const s2 = await state('clear-again');
        const checks = {
          startClear: s0.cfgGlass === false && !s0.bodyCls.includes('glass-blur'),
          classOn: s1.cfgGlass === true && s1.bodyCls.includes('glass-blur'),
          clearNoBlur: glassAll(s0, (s) => s.filter === 'none'),
          blurAllUnified: glassAll(s1, (s) => s.filter === 'blur(28px) saturate(1.2)'),
          materialUnified: glassAll(s1, glassUnified),
          radii: glassAll(s1, glassRadiusOk),
          backClear: s2.cfgGlass === false && !s2.bodyCls.includes('glass-blur') && glassAll(s2, (s, k) => s.filter === 'none' && glassUnified(s, k)),
          // 分级递增：L1 < L2 < L3 < L4（不再要求所有面同一透明度）
          tierOrder: ['music', 'control', 'settings', 'mini'].every((k, i, arr) => i === 0 || glassAlpha(s1[arr[i - 1]].bg) < glassAlpha(s1[k].bg)),
          fpsClearOk: f0.fps >= 50, fpsBlurOk: f1.fps >= 50,
          entryAnimTransformOnly: ENTRY_KF.every((n) => kf[n] && /transform/.test(kf[n]) && !/opacity/.test(kf[n])),
          ctxClear: !!c0 && c0.filter === 'none' && glassAlpha(c0.bg) === glassAlpha(GLASS_TIER.L4),
          ctxBlur: !!c1 && c1.filter === 'blur(28px) saturate(1.2)' && glassAlpha(c1.bg) === glassAlpha(GLASS_TIER.L4),
          heroPseudoBlur: !!s1.heroLayer && s1.heroLayer.elFilter === 'none' && s1.heroLayer.isolation === 'isolate'
            && (s1.heroLayer.beforeBackdrop === 'blur(28px) saturate(1.2)' || s1.heroLayer.beforeFilter === 'blur(28px) saturate(1.2)'),
          heroWallpaperBlur: !!s1.heroLayer && s1.heroLayer.bgImage === true
            && s1.heroLayer.beforeBackdrop === 'none' && s1.heroLayer.beforeFilter === 'blur(28px) saturate(1.2)',
        };
        console.log('[smoke-glass] fps', JSON.stringify({ clear: f0, blur: f1 }));
        const result = { ...checks, all: Object.values(checks).every(Boolean), missing: Object.keys(GLASS_SEL).filter(k => !s1[k]) };
        console.log('[smoke-glass] checks', JSON.stringify(result));
        recordSmokeChecks(result);
        quitSmoke(app);
      } catch (e) { console.error('[smoke] glass failed', e); quitSmoke(app, true); }
    }, 2600);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_GLASS_CANDIDATES) {
    // 第二轮候选对比：同一真实壁纸 × A/B/C × 清透/磨砂；只注入临时变量，不改生产材质。
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const beforeGlass = config.glass === true;
    const probe = async () => JSON.parse(await js(`(() => {
      const pv = (s) => { const c = getComputedStyle(document.querySelector(s)); return { bg: c.backgroundColor, border: c.border, shadow: c.boxShadow, filter: c.backdropFilter }; };
      return JSON.stringify({ music: pv('#home-music'), dock: pv('.dock-group'), hero: pv('#hero'), ext: pv('#ext-panel'), drawer: pv('#drawer-panel') });
    })()`));
    setTimeout(async () => {
      try {
        if (!Object.keys(GLASS_CANDIDATE_CSS).length || !Object.values(GLASS_CANDIDATE_CSS).every(isNonEmptyCss)) {
          throw new Error('GLASS_CANDIDATE_CSS is empty');
        }
        await js("(() => { const s = document.createElement('style'); s.id = 'glass-candidate-override'; document.head.appendChild(s); return true; })()");
        for (const [id, css] of Object.entries(GLASS_CANDIDATE_CSS)) {
          await js(`document.querySelector('#glass-candidate-override').textContent = ${JSON.stringify(css)}; true`);
          await js("window.desktop.setSetting('glass', false); true");
          await wait(550);
          const clear = await probe();
          await captureFresh(win, undefined, smokeShotPath(`preview-candidate-${id}-clear.png`));
          await js("window.desktop.setSetting('glass', true); true");
          await wait(650);
          const blur = await probe();
          await captureFresh(win, undefined, smokeShotPath(`preview-candidate-${id}-blur.png`));
          console.log(`[smoke-candidates] ${id}`, JSON.stringify({ clear, blur }));
        }
        await js("document.querySelector('#glass-candidate-override').remove(); true");
        await js("window.desktop.setSetting('glass', " + JSON.stringify(beforeGlass) + "); true");
        console.log('[smoke-candidates] done');
        app.quit();
      } catch (e) { console.error('[smoke] candidates failed', e); app.quit(); }
    }, 2600);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_GLASSWALL) {
    // 多壁纸玻璃回归：红 / 绿森林 / 白 / 黑 四张合成壁纸 × 清透 / 磨砂两态。
    // 走真实壁纸链路（config.wallpaper → matetv-wallpaper:// 协议 → 渲染层重挂壁纸并重采亮度），
    // 因此 body.wall-light / wall-top-light 是壁纸自己算出来的，不是手工塞的。
    // 校验：各壁纸下玻璃材质参数完全一致（材质不随壁纸漂移）；白壁纸触发 wall-light 且文字切墨色；
    //       红/绿/黑壁纸不误触发 wall-light；截图留档 preview-<tag>-<壁纸>-<状态>.png
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const tag = process.env.SMOKE_TAG || 'glasswall';
    const cap = async (name) => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(smokeShotPath(name), img.toPNG()); } catch (e) { console.error('[smoke] capture failed', e); } };
    const walls = writeWallpapers(path.join(app.getPath('userData'), 'test-wallpapers'));
    const before = JSON.stringify({ wallpaper: config.wallpaper, glass: config.glass });
    const state = async (label) => {
      const j = JSON.parse(await js(`(() => {
        const pv = (s) => {
          const e = document.querySelector(s); if (!e) return null; const c = getComputedStyle(e);
          const before = getComputedStyle(e, '::before');
          const filter = s === '#hero' ? (before.backdropFilter !== 'none' ? before.backdropFilter : before.filter) : c.backdropFilter;
          return { filter, bg: c.backgroundColor, bw: c.borderTopWidth, bc: c.borderTopColor, r: c.borderTopLeftRadius, sh: c.boxShadow, color: c.color };
        };
        const out = { bodyCls: document.body.className };
        for (const [k, s] of Object.entries(${JSON.stringify(GLASS_SEL)})) out[k] = pv(s);
        out.ink = { hero: pv('#hero').color, clock: pv('#clock').color, obTitle: pv('.ob-title').color, mcName: pv('.mc-name').color, sceneAdd: pv('#scene-add').color, status: pv('.status-btn').color };
        return JSON.stringify(out);
      })()`));
      console.log(`[smoke-glasswall] ${label}`, JSON.stringify(j));
      return j;
    };
    setTimeout(async () => {
      try {
        const results = {};
        // 整理工具条默认隐藏：截图时临时显示，便于核对它是否也统一到同一套玻璃材质（不影响功能逻辑）
        await js("document.querySelector('#organize-bar').hidden = false; true");
        // SMOKE_GLASS_OLD=1：先单独截一组旧材质对照（带 old- 前缀），随后移除注入，
        // 继续跑当前新材质的完整断言，避免旧覆盖层把新材质验收一起污染
        if (process.env.SMOKE_GLASS_OLD) {
          if (!isNonEmptyCss(OLD_GLASS_CSS) || !/\.home-wide[\s\S]*rgba\(255,\s*255,\s*255,\s*\.15\)/.test(OLD_GLASS_CSS)
            || !/#search-panel[\s\S]*rgba\(255,\s*255,\s*255,\s*\.96\)/.test(OLD_GLASS_CSS)) {
            throw new Error('OLD_GLASS_CSS missing baseline declarations');
          }
          await js(`(() => { const s = document.createElement('style'); s.id = 'old-glass-override'; s.textContent = ${JSON.stringify(OLD_GLASS_CSS)}; document.head.appendChild(s); return true; })()`);
          await wait(400);
          await js("window.desktop.setSetting('glass', true); true");
          await wait(700);
          for (const [name, file] of Object.entries(walls)) {
            config.wallpaper = file; saveConfig(config);
            win.webContents.send('wallpaper-changed', file);
            await wait(1700);
            await cap(`preview-${tag}-old-${name}-blur.png`);
            await js("window.desktop.setSetting('glass', false); true");
            await wait(700);
            await cap(`preview-${tag}-old-${name}-clear.png`);
            await js("window.desktop.setSetting('glass', true); true");
            await wait(500);
          }
          await js("document.querySelector('#old-glass-override')?.remove(); true");
          await wait(450);
        }
        await js("window.desktop.setSetting('glass', true); true");
        await wait(700);
        for (const [name, file] of Object.entries(walls)) {
          config.wallpaper = file; saveConfig(config);
          win.webContents.send('wallpaper-changed', file);
          await wait(1700);
          const sBlur = await state(`${name}/blur`);
          await cap(`preview-${tag}-${name}-blur.png`);
          await js("window.desktop.setSetting('glass', false); true");
          await wait(700);
          const sClear = await state(`${name}/clear`);
          await cap(`preview-${tag}-${name}-clear.png`);
          await js("window.desktop.setSetting('glass', true); true");
          await wait(600);
          results[name] = {
            cls: sBlur.bodyCls,
            unifiedBlur: glassAll(sBlur, glassUnified),
            radii: glassAll(sBlur, glassRadiusOk),
            blurOn: glassAll(sBlur, (s) => s.filter === 'blur(28px) saturate(1.2)'),
            unifiedClear: glassAll(sClear, glassUnified),
            noBlurClear: glassAll(sClear, (s) => s.filter === 'none'),
            ink: sBlur.ink,
          };
        }
        // 浅色壁纸：白壁纸必须触发 wall-light，且主时钟/页名文字切墨色；暗壁纸不得误触发
        const lightOk = !!(results.white && results.white.cls.includes('wall-light'));
        const darkOk = ['red', 'green', 'black'].every(k => results[k] && !results[k].cls.includes('wall-light'));
        const inkDark = results.white && results.white.ink && /^rgb\(28, 29, 36\)/.test(results.white.ink.hero || '');
        const checks = {
          lightOk, darkOk, inkDark,
          materials: Object.values(results).every(r => r.unifiedBlur && r.unifiedClear),
          radii: Object.values(results).every(r => r.radii),
          blurToggle: Object.values(results).every(r => r.blurOn && r.noBlurClear),
        };
        const result = { ...checks, all: Object.values(checks).every(Boolean) };
        console.log('[smoke-glasswall] checks', JSON.stringify(result));
        recordSmokeChecks(result);
        // 还原测试前的壁纸与毛玻璃开关
        const b = JSON.parse(before);
        config.wallpaper = b.wallpaper; saveConfig(config);
        await js("window.desktop.setSetting('glass', " + JSON.stringify(!!b.glass) + "); true");
        win.webContents.send('wallpaper-changed', b.wallpaper || '');
        await wait(400);
        quitSmoke(app);
      } catch (e) { console.error('[smoke] glasswall failed', e); quitSmoke(app, true); }
    }, 2600);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_EXT) {
    // 拓展页自适应高度回归：空态（3 行）→ 14 个应用（2 行 308）→ 24 个（3 行 414）→ 26 个（封顶 420 且内部滚动）
    // 建议配独立 SMOKE_USERDATA：会在末尾新建一个拓展页并添加 26 个应用
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const cap = async (name) => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(smokeShotPath(name), img.toPNG()); } catch (e) { console.error('[smoke] capture failed', e); } };
    const state = async (tag) => {
      const s = JSON.parse(await js(`(() => {
        const p = document.querySelector('#ext-panel'), g = document.querySelector('#ext-grid');
        const cs = p ? getComputedStyle(p) : null;
        const cells = document.querySelectorAll('#ext-grid .ext-cell');
        const tile = document.querySelector('#ext-grid .ext-app .tile');
        const pr = p.getBoundingClientRect(), sc = document.querySelector('#scenes').getBoundingClientRect();
        return JSON.stringify({
          w: p ? p.offsetWidth : 0, h: p ? p.offsetHeight : 0,
          centerDy: +(((pr.top + pr.bottom) / 2 - (sc.top + sc.bottom) / 2)).toFixed(1),
          radius: cs ? cs.borderTopLeftRadius : '', blur: cs ? cs.backdropFilter : '',
          cells: cells.length, empty: !!document.querySelector('#ext-empty'),
          emptyAdd: !!document.querySelector('.ext-empty-add'),
          addBtnHidden: !!(document.querySelector('#ext-add-btn') && document.querySelector('#ext-add-btn').hidden),
          cols: g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
          tile: tile ? tile.offsetWidth : 0,
          scroll: g ? g.scrollHeight > g.clientHeight + 1 : false,
        });
      })()`));
      console.log(`[smoke-ext] ${tag}`, JSON.stringify(s));
      return s;
    };
    const addApps = (from, n) => js(`(() => {
      const list = [...document.querySelectorAll('#drawer-grid .drawer-app')];
      for (const b of list.slice(${from}, ${from + n})) b.click();
      return JSON.stringify({ total: list.length, picked: list.slice(${from}, ${from + n}).map(b => b.dataset.name) });
    })()`);
    setTimeout(async () => {
      try {
        await state('initial');
        await cap('preview-ext-initial.png');
        await js("document.querySelector('#scene-add').click(); true");
        await wait(900);
        const s0 = await state('empty');
        await cap('preview-ext-empty.png');
        const emptyClicked = await js("(() => { const b = document.querySelector('.ext-empty-add'); if (!b) return false; b.click(); return true; })()");
        await wait(500);
        const emptyDrawerOpen = await js("!document.querySelector('#drawer').hidden");
        const a1 = JSON.parse(await addApps(0, 14));
        await js("document.querySelector('#drawer-close').click(); true"); await wait(600);
        const s14 = await state('14');
        await cap('preview-ext-14.png');
        await js("document.querySelector('#ext-add-btn').click(); true"); await wait(500);
        const a2 = JSON.parse(await addApps(14, 10));
        await js("document.querySelector('#drawer-close').click(); true"); await wait(600);
        const s24 = await state('24');
        await cap('preview-ext-24.png');
        await js("document.querySelector('#ext-add-btn').click(); true"); await wait(500);
        const a3 = JSON.parse(await addApps(24, 2));
        await js("document.querySelector('#drawer-close').click(); true"); await wait(600);
        const s26 = await state('26');
        await cap('preview-ext-26.png');
        const checks = {
          // 空态：链头文字已删、添加键隐藏 → #ext-head 整行收起，高度只剩 3 行网格 + 内边距（实测 356）
          emptyPanel: s0.w === 1166 && s0.h >= 345 && s0.h <= 365 && s0.empty === true && s0.emptyAdd === true && s0.addBtnHidden === true
            && emptyClicked === true && emptyDrawerOpen === true && s0.radius === '24px' && (s0.blur || 'none') === 'none',
          filled14: s14.cells === 14 && s14.h === 308 && s14.cols === 8 && s14.tile === 64 && s14.scroll === false && s14.addBtnHidden === false,
          filled24: s24.cells === 24 && s24.h === 414 && s24.scroll === false,
          overflow26: s26.cells === 26 && s26.h === 420 && s26.scroll === true,
          centered: Math.abs(s0.centerDy) <= 1 && Math.abs(s14.centerDy) <= 1 && Math.abs(s24.centerDy) <= 1,
        };
        console.log('[smoke-ext] added', JSON.stringify({ a1, a2, a3 }));
        const result = { ...checks, all: Object.values(checks).every(Boolean) };
        console.log('[smoke-ext] checks', JSON.stringify(result));
        recordSmokeChecks(result);
        console.log('[smoke-ext] done');
        quitSmoke(app);
      } catch (e) { console.error('[smoke] ext failed', e); quitSmoke(app, true); }
    }, 2600);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_INDICATOR) {
    // 首页文件夹 3×3 + 页码指示条回归：影视/常用网格规格、"+" 的圆钮材质、与 Dock 的间距及全屏切换时的同步升降
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const pagesBefore = JSON.stringify(config.pages || []); // 场景会临时补两个拓展页，结束时还原
    const geom = async () => JSON.parse(await js(`(() => {
      const box = (el) => { const b = el.getBoundingClientRect(); return { top: +b.top.toFixed(2), bottom: +b.bottom.toFixed(2), width: +b.width.toFixed(2), height: +b.height.toFixed(2) }; };
      const pill = document.querySelector('#scene-pill'), add = document.querySelector('#scene-add'), dock = document.querySelector('#dock'), bar = document.querySelector('#scene-bar');
      const grid = (sel) => { const el = document.querySelector(sel); if (!el) return null; const cs = getComputedStyle(el); return { cols: cs.gridTemplateColumns.split(' ').filter(Boolean).length, rows: cs.gridTemplateRows.split(' ').filter(Boolean).length }; };
      const tile = (sel) => { const el = document.querySelector(sel + ' .tile'); return el ? el.offsetWidth : 0; };
      const acs = getComputedStyle(add);
      return JSON.stringify({
        dock: box(dock), bar: box(bar), add: box(add),
        music: box(document.querySelector('#home-music')), video: box(document.querySelector('#home-video')), folder: box(document.querySelector('#home-folder')),
        musicH: document.querySelector('#home-music').offsetHeight, videoH: document.querySelector('#home-video').offsetHeight, folderH: document.querySelector('#home-folder').offsetHeight,
        musicW: document.querySelector('#home-music').offsetWidth, videoW: document.querySelector('#home-video').offsetWidth, folderW: document.querySelector('#home-folder').offsetWidth,
        cardRadius: getComputedStyle(document.querySelector('#home-music')).borderTopLeftRadius,
        folderRadius: getComputedStyle(document.querySelector('#home-folder')).borderTopLeftRadius,
        dockRadius: getComputedStyle(document.querySelector('.dock-group')).borderTopLeftRadius,
        addInPill: pill.contains(add), addRadius: acs.borderRadius, addBg: acs.backgroundColor, addBorder: acs.borderTopWidth,
        dots: [...pill.querySelectorAll('.scene-dot')].map(d => Math.round(d.getBoundingClientRect().height)),
        videoGrid: grid('#home-video .hf-grid'), folderGrid: grid('#home-folder .hf-grid'),
        videoTile: tile('#home-video'), folderTile: tile('#home-folder'),
        videoNames: document.querySelectorAll('#home-video .hf-name').length,
        videoColsAttr: document.querySelector('#home-video') ? document.querySelector('#home-video').dataset.cols : '',
        tb: getComputedStyle(document.documentElement).getPropertyValue('--tb').trim(),
      });
    })()`));
    setTimeout(async () => {
      try {
        // 页码点需要 ≥3 个页面才能核对「所有点等高」：先补两个空拓展页，结束时还原
        for (let i = 0; i < 2; i++) { await js("document.querySelector('#scene-add').click(); true"); await wait(400); }
        await js("document.querySelectorAll('#scene-bar .scene-dot')[0].click(); true");
        await wait(450);
        const g0 = await geom();
        // 首页左上时间卡片 / 拓展页右上小玻璃时钟
        const head = async () => JSON.parse(await js(`(() => {
          const h = document.querySelector('#hero'), e = document.querySelector('#ext-clock');
          const hs = getComputedStyle(h), es = getComputedStyle(e);
          const p = document.querySelector('#ext-panel'), g = document.querySelector('#ext-grid');
          return JSON.stringify({
            pageExt: document.body.classList.contains('page-ext'),
            heroShown: hs.display !== 'none', heroRadius: hs.borderTopLeftRadius,
            extShown: es.display !== 'none', extText: e.textContent, extW: Math.round(e.getBoundingClientRect().width),
            extH: Math.round(e.getBoundingClientRect().height), extRadius: es.borderTopLeftRadius,
            extBg: es.backgroundColor, extBorder: es.borderTopWidth,
            panelW: p ? p.offsetWidth : 0, panelH: p ? p.offsetHeight : 0,
            panelRadius: p ? getComputedStyle(p).borderTopLeftRadius : '',
            panelFilter: p ? getComputedStyle(p).backdropFilter : '',
            extCount: (document.querySelector('#ext-count') || {}).textContent || '',
            extEmpty: !!document.querySelector('#ext-empty'),
            extAddBtn: !!document.querySelector('#ext-add-btn'),
            extZone: g ? g.dataset.sortZone || '' : '',
          });
        })()`));
        const headHome = await head();
        await js("document.querySelector('#scene-add').click(); true");
        await wait(500);
        const headExt = await head();
        await js("document.querySelectorAll('#scene-bar .scene-dot')[0].click(); true");
        await wait(450);
        const headBack = await head();
        await js("window.desktop.setSetting('fullscreen', false); true");
        await wait(900);
        const gOff = await geom();
        await js("window.desktop.setSetting('fullscreen', true); true");
        await wait(900);
        const gOn = await geom();
        const gap = (g) => +(g.dock.top - g.bar.bottom).toFixed(2);
        // 环境无法真正显隐任务栏时 --tb 不变，Dock 自然不动：此时该项无可验证，不计失败（记录在 state 里）
        const tbChanged = gOff.tb !== gOn.tb;
        const checks = {
          videoGrid3x3: !!g0.videoGrid && g0.videoGrid.cols === 3 && g0.videoGrid.rows === 3,
          folderGrid3x3: !!g0.folderGrid && g0.folderGrid.cols === 3 && g0.folderGrid.rows === 3,
          bothTiles62: g0.videoTile === 62 && g0.folderTile === 62,
          videoNoNames: g0.videoNames === 0 && g0.videoColsAttr === '3',
          addInPill: g0.addInPill === true,
          addRound: g0.addRadius === '50%' && g0.add.width === g0.add.height,
          addVisibleFill: g0.addBg !== 'rgba(0, 0, 0, 0)' && g0.addBorder !== '0px',
          dotsAll12: g0.dots.length >= 3 && g0.dots.every(h => h === g0.dots[0]),
          gapNearDock: gap(g0) >= 4 && gap(g0) <= 16,
          allCards272: g0.musicH === 272 && g0.videoH === 272 && g0.folderH === 272,
          bothFoldersSquare272: g0.videoH === 272 && g0.videoW === 272 && g0.folderH === 272 && g0.folderW === 272,
          wideMusic570: g0.musicW === 570 && g0.musicH === 272,
          topsAndBottomsAligned: Math.abs(g0.music.top - g0.video.top) < 1 && Math.abs(g0.music.top - g0.folder.top) < 1 && Math.abs(g0.music.bottom - g0.video.bottom) < 1 && Math.abs(g0.folder.bottom - g0.video.bottom) < 1,
          radiusMatchesDock: g0.cardRadius === '24px' && g0.folderRadius === g0.dockRadius && g0.cardRadius === g0.dockRadius,
          homeTimeCard: headHome.heroShown === true && headHome.extShown === false && headHome.heroRadius === '24px',
          extMiniClock: headExt.pageExt === true && headExt.heroShown === false && headExt.extShown === true
            && /^\d{2}:\d{2}$/.test(headExt.extText) && headExt.extW > 0 && headExt.extH > 0
            && headExt.extBg !== 'rgba(0, 0, 0, 0)' && headExt.extBorder !== '0px',
          // 面板高度随行数自适应：空态 3 行网格 + 内边距（页头因无标题且添加键隐藏而收起，约 356，上限 420）；自检强制清透（config.glass=false）时面板不带模糊，模糊由 SMOKE_GLASS 回归
          extGlassPanel: headExt.panelW === 1166 && headExt.panelH >= 345 && headExt.panelH <= 365 && headExt.panelRadius === '24px'
            && (headExt.panelFilter || 'none') === 'none'
            && headExt.extCount === ''
            && headExt.extEmpty === true && headExt.extAddBtn === true && headExt.extZone === 'ext',
          backToHomeTime: headBack.pageExt === false && headBack.heroShown === true && headBack.extShown === false,
          fullscreenOffMovesDock: tbChanged ? gOn.dock.top - gOff.dock.top > 1 : true,
          indicatorFollowsDock: Math.abs((gOn.dock.top - gOff.dock.top) - (gOn.bar.top - gOff.bar.top)) < 1 && Math.abs(gap(gOn) - gap(gOff)) < 1,
        };
        console.log('[smoke] indicator-state', JSON.stringify({ g0, gOff, gOn, gapOn: gap(gOn), gapOff: gap(gOff), tbOff: gOff.tb, tbOn: gOn.tb, tbChanged, headHome, headExt, headBack }));
        const failed = Object.keys(checks).filter(k => !checks[k]);
        const result = { ...checks, all: failed.length === 0, failed };
        console.log('[smoke] indicator-checks', JSON.stringify(result));
        recordSmokeChecks(result);
        try { config.pages = JSON.parse(pagesBefore); saveConfig(config); }
        catch (e) { console.error('[smoke] indicator restore failed', e && e.message); } // 还原失败必须可见，不能被静默吞掉
        console.log('[smoke] indicator done');
        quitSmoke(app);
      } catch (e) { console.error('[smoke] indicator failed', e); quitSmoke(app, true); }
    }, 2600);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_WEATHER) {
    // 天气网络请求回归：卡片可见 → 仍有 IP 定位/天气请求；卡片已删除（showTimeWeather=false）→ 零请求
    // 口径：统计渲染层会话对 4 个天气域名的“出站请求发起次数”（webRequest.onBeforeRequest 计发起，
    // 与网络是否连通无关），每次测量前整页重载，保证是“启动即请求”的同一口径。
    const { session } = require('electron');
    const HOSTS = ['api.open-meteo.com', 'api.bigdatacloud.net', 'get.geojs.io', 'api.ipapi.is'];
    const hits = [];
    let hooked = true;
    try {
      session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
        try { const u = new URL(details.url); if (HOSTS.includes(u.hostname)) hits.push(u.hostname + u.pathname); } catch (e) { /* 忽略非 URL */ }
        cb({});
      });
    } catch (e) { hooked = false; console.error('[smoke-weather] hook failed', e.message); }
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const original = JSON.stringify({
      showTimeWeather: config.showTimeWeather,
      homeLayout: config.homeLayout || null,
      removedCards: config.removedCards || [],
    });
    const cap = async (name) => {
      try { await captureFresh(win, undefined, path.join(app.getPath('userData'), name)); }
      catch (e) { console.error('[smoke-weather] capture failed', e.message); }
    };
    const measure = (visible) => new Promise((resolve) => {
      config.showTimeWeather = visible; saveConfig(config);
      hits.length = 0;
      const timer = setTimeout(() => resolve({ timedOut: true, hits: hits.slice() }), 25000);
      win.webContents.once('did-finish-load', () => {
        setTimeout(() => { clearTimeout(timer); resolve({ timedOut: false, hits: hits.slice() }); }, 2500);
      });
      win.webContents.reload();
    });
    // 长按 800ms 打开卡片菜单（与整理态同一套长按语义：按下→>800ms→菜单保留）
    const longPress = async (sel) => {
      await js(`(() => {
        const el = document.querySelector('${sel}'); if (!el) return 'no-el';
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, pointerId: 7, pointerType: 'mouse' }));
        return 'down';
      })()`);
      await wait(1100);
      await js("document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: 0, clientY: 0, button: 0, pointerId: 7, pointerType: 'mouse' })); true");
    };
    const clickMenuItem = (text) => js(`(() => {
      const b = [...document.querySelectorAll('#ctx-menu .menu-item')].find(x => x.textContent.includes(${JSON.stringify(text)}));
      if (!b) return 'no-item'; b.click(); return 'clicked';
    })()`);
    setTimeout(async () => {
      let result = { all: false };
      try {
        const hidden = await measure(false);  // ① 启动时卡片已删除（持久化配置）
        await cap('smoke-weather-card-hidden.png');
        const shown = await measure(true);    // ② 启动时卡片可见
        await cap('smoke-weather-card-visible.png');
        // ③ 交互路径：长按卡片 → 删除时间天气 → 卡片隐藏并写回配置；再从空白菜单恢复 → 卡片回来且重新联网
        await longPress('#hero');
        const menuText = await js("[...document.querySelectorAll('#ctx-menu .menu-item')].map(b => b.textContent).join('|')");
        const delClick = await clickMenuItem('删除时间天气');
        await wait(500);
        const heroHidden = await js("document.querySelector('#hero').hidden === true");
        const cfgAfterDelete = await js("(async () => (await window.desktop.getSettings()).showTimeWeather)()");
        hits.length = 0;
        await wait(1500);
        const afterDeleteHits = hits.slice();
        await js("document.querySelector('#wallpaper').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 280, clientY: 620 })); true");
        await wait(400);
        const restoreClick = await clickMenuItem('恢复默认布局');
        await wait(1800);
        const heroShown = await js("document.querySelector('#hero').hidden === false");
        const cfgAfterRestore = await js("(async () => (await window.desktop.getSettings()).showTimeWeather)()");
        const restoreHits = hits.slice();
        await cap('smoke-weather-after-restore.png');
        // ④ 手动刷新：卡片可见时长按菜单里的「刷新天气」仍应发起一次请求
        await wait(2600); // 等恢复提示的 toast 收起，避免它盖住卡片吃掉 pointerdown
        // 长按 800ms 会进入整理态（官方语义：整理态菜单靠短按触发），先 Esc 退出整理态再长按
        await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
        await wait(400);
        await longPress('#hero');
        const manualDiag = await js("JSON.stringify({ menu: !!document.querySelector('#ctx-menu'), organizing: document.body.classList.contains('organizing'), heroHidden: document.querySelector('#hero').hidden, toastHidden: document.querySelector('#toast').hidden })");
        hits.length = 0; // 先清零再点击：fetch 在点击回调里同步发出，晚清零会把这次请求抹掉
        const manualClick = await clickMenuItem('刷新天气');
        await wait(1800);
        const manualHits = hits.slice();
        const checks = {
          hooked,
          hiddenNoRequest: hidden.hits.length === 0,
          visibleHasRequest: shown.hits.length >= 1,
          menuHasDelete: String(menuText).includes('删除时间天气'),
          deleteApplied: delClick === 'clicked' && heroHidden === true && cfgAfterDelete === false,
          noRequestAfterDelete: afterDeleteHits.length === 0,
          restoreApplied: restoreClick === 'clicked' && heroShown === true && cfgAfterRestore === true,
          requestAfterRestore: restoreHits.length >= 1,
          manualRefreshWorks: manualClick === 'clicked' && manualHits.length >= 1,
        };
        result = { ...checks, all: Object.values(checks).every(Boolean), hidden: hidden.hits, shown: shown.hits, afterDeleteHits, restoreHits, manualHits, manualClick, manualDiag, menuText };
        console.log('[smoke-weather] checks', JSON.stringify(result));
        recordSmokeChecks(result);
      } catch (e) {
        console.error('[smoke-weather] failed', e);
        recordSmokeChecks({ all: false });
      }
      try {
        const o = JSON.parse(original);
        config.showTimeWeather = o.showTimeWeather;
        config.homeLayout = o.homeLayout;
        config.removedCards = o.removedCards;
        saveConfig(config);
      } catch (e) { /* 还原失败不致命 */ }
      console.log('[smoke-weather] done');
      quitSmoke(app, !result.all);
    }, 3000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_ICONS) {
    // 只跑图标全量提取 + 截图（由 extractIcons 回调收尾）
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_SECURITY) {
    // 安全自检：IPC 来源与参数校验 / 窗口导航 / preload 订阅生命周期
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const cfgPath = path.join(app.getPath('userData'), 'config.json');
    const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch { return {}; } };
    // 桩掉 shell：既能验证“被放行时确实调用了 shell”，又不会真的启动任何程序
    const shellCalls = [];
    const realOpenPath = shell.openPath, realOpenExternal = shell.openExternal;
    shell.openPath = (p) => { shellCalls.push({ fn: 'openPath', arg: p }); return Promise.resolve(''); };
    shell.openExternal = (u) => { shellCalls.push({ fn: 'openExternal', arg: u }); return Promise.resolve(''); };
    const warns = [];
    const realWarn = console.warn;
    console.warn = (...a) => { warns.push(a.map(String).join(' ')); realWarn.apply(console, a); };
    setTimeout(async () => {
      try {
        const before = readCfg();
        // ① launch-app：非法一律拒绝且不碰 shell；合法（扫描内路径 / ms-settings:）必须放行
        const apps = await js('window.desktop.getApps()');
        const sample = (apps || []).find(a => /\.lnk$/i.test(a.path || '')) || null;
        const samplePath = sample ? sample.path : '';
        const launchJs = `(async () => {
          const d = window.desktop;
          const out = {};
          out.drivePath = await d.launchApp('C:\\\\Users\\\\Public\\\\smoke-marker.cmd', 'marker');
          out.https = await d.launchApp('https://example.com/', 'evil');
          out.fileUri = await d.launchApp('file:///C:/Windows/System32/calc.exe', 'calc');
          out.custom = await d.launchApp('evilcmd://run', 'x');
          out.notString = await d.launchApp(123, 'x');
          out.scanned = await d.launchApp(${JSON.stringify(samplePath)}, 'scanned-app');
          out.msSettings = await d.launchApp('ms-settings:bluetooth', '蓝牙');
          return JSON.stringify(out);
        })()`;
        const launchRes = JSON.parse(await js(launchJs));
        await wait(300);
        const blocked = warns.filter(w => w.includes('[ipc] blocked'));
        const calls = shellCalls.slice();
        console.log('[smoke-sec] launch', JSON.stringify({
          res: launchRes,
          shellCalls: calls.map(c => c.fn + ':' + String(c.arg).slice(0, 48)),
          blocked: blocked.map(w => w.slice(0, 72)),
        }));
        const launchChecks = {
          illegalRejected: launchRes.drivePath === false && launchRes.https === false && launchRes.fileUri === false && launchRes.custom === false && launchRes.notString === false,
          illegalNoShell: !calls.some(c => /smoke-marker|example\.com|calc\.exe|evilcmd/.test(String(c.arg))),
          drivePathTreatedAsPath: blocked.some(w => w.includes('blocked path not in app scan')),
          schemeRejected: blocked.some(w => w.includes('blocked uri scheme: https:')),
          scannedPathAllowed: !!sample && launchRes.scanned !== false && calls.some(c => c.fn === 'openPath' && c.arg === samplePath),
          msSettingsAllowed: launchRes.msSettings !== false && calls.some(c => c.fn === 'openExternal' && c.arg === 'ms-settings:bluetooth'),
        };
        const launchResult = { ...launchChecks, all: Object.values(launchChecks).every(Boolean) };
        console.log('[smoke-sec] launch-checks', JSON.stringify(launchResult));
        recordSmokeChecks(launchResult);
        // ② window.open 不得产生新窗口
        const openRes = JSON.parse(await js(`(() => {
          let opened = false;
          try { opened = !!window.open('about:blank', '_blank'); } catch (e) { opened = 'threw:' + e.message; }
          return JSON.stringify({ opened });
        })()`));
        const winCount = BrowserWindow.getAllWindows().length;
        const windowChecks = { noNewWindow: openRes.opened === false, singleWindow: winCount === 1 };
        const windowResult = { ...openRes, winCount, ...windowChecks, all: Object.values(windowChecks).every(Boolean) };
        console.log('[smoke-sec] window', JSON.stringify(windowResult));
        recordSmokeChecks(windowResult);
        // ③ 非法 settings / pages / 使用记录 / 音量亮度：必须被忽略
        const cfgRes = JSON.parse(await js(`(async () => {
          const d = window.desktop;
          const s0 = await d.getSettings();
          await d.setSetting('fullscreen', 'not-a-bool');
          await d.setSetting('dockApps', 'not-an-array');
          await d.setSetting('unknownKey', 'x');
          await d.setSetting('lastPage', 'abc');
          await d.setSetting('homeLayout', [{ id: 'x', type: 'evil' }]);
          await d.setSetting('homeLayout', []);
          await d.setPages('not-an-array');
          await d.setPages([{ evil: 1, name: 'x'.repeat(999), apps: 'no' }]);
          await d.recordUsage({ path: 'ms-settings:bluetooth', name: 'x' });
          await d.recordUsage({ path: 123, name: 'x' });
          await d.setVolume('abc');
          await d.setBrightness(9999);
          const lyrBad = await d.getLyrics({ title: 123, artist: {}, album: [], duration: 'x' });
          const lyrLong = await d.getLyrics({ title: 'x'.repeat(999), artist: 'y', duration: 1e12 });
          const s1 = await d.getSettings();
          return JSON.stringify({ before: s0, after: s1, layoutInvalidIgnored: JSON.stringify(s0.homeLayout) === JSON.stringify(s1.homeLayout) && Array.isArray(s0.homeLayout) && s0.homeLayout.length > 0, lyricsBad: !lyrBad || (lyrBad.synced === '' && lyrBad.plain === ''), lyricsLong: !lyrLong || (lyrLong.synced === '' && lyrLong.plain === '') });
        })()`));
        await wait(400);
        const after = readCfg();
        const usageKeys = Object.keys(after.usage || {});
        const configChecks = {
          pagesUnchanged: JSON.stringify(before.pages) === JSON.stringify(after.pages),
          fullscreenUnchanged: before.fullscreen === after.fullscreen,
          dockUnchanged: JSON.stringify(before.dockApps) === JSON.stringify(after.dockApps),
          lastPageUnchanged: before.lastPage === after.lastPage,
          notifConfigRemoved: !('notifications' in after) && !('notifRead' in after),
          schemeUsage: usageKeys.some(k => /^[a-z][a-z0-9+.-]+:/i.test(k)),
          settingsSame: JSON.stringify(cfgRes.before) === JSON.stringify(cfgRes.after),
          lyricsBadEmpty: cfgRes.lyricsBad === true,
          lyricsLongEmpty: cfgRes.lyricsLong === true,
          layoutInvalidIgnored: cfgRes.layoutInvalidIgnored === true,
        };
        const configResult = {
          ...configChecks,
          noSchemeUsage: !configChecks.schemeUsage,
          all: Object.entries(configChecks).every(([k, v]) => k === 'schemeUsage' ? !v : v === true),
        };
        console.log('[smoke-sec] config', JSON.stringify(configResult));
        recordSmokeChecks(configResult);
        // ④ preload API 面完整 + 退订后不再回调
        const apiRes = JSON.parse(await js(`(async () => {
          const d = window.desktop;
          const expect = ${JSON.stringify(["getConfig","getApps","getIcons","launchApp","openMusic","getDeviceInfo","getQuickState","onQuickState","setVolume","setBrightness","recordUsage","getUsage","removeUsage","onUsageChanged","onOpenSettings","getDisplayInfo","onDisplayChanged","getSettings","setSetting","clearWallpaper","onSettingsChanged","showOriginalDesktop","setPages","editAction","getVersion","pickWallpaper","getWallpaperData","getWallpaperPresets","setWallpaperPreset","onWallpaperChanged","onIconsReady","getMediaState","onMediaState","onMediaProgress","mediaCommand","getLyrics"])};
          const droppedNotif = ["pushNotification","getNotifications","clearNotifications","markNotificationsRead","onNotificationsChanged"].filter(k => k in d);
          const notifDom = ["#btn-notif","#notif-pop","#notif-badge"].filter(s => document.querySelector(s));
          const missing = expect.filter(k => typeof d[k] !== 'function');
          const extra = Object.keys(d).filter(k => !expect.includes(k)); // 契约外多暴露的 API：不允许
          const onKeys = expect.filter(k => k.startsWith('on'));
          const noUnsub = onKeys.filter(k => { try { return typeof d[k](() => {}) !== 'function'; } catch (e) { return true; } });
          let hits = 0;
          const off = d.onSettingsChanged(() => { hits++; });
          await d.setSetting('glow', false);
          await new Promise(r => setTimeout(r, 400));
          const fired = hits;
          off();
          await d.setSetting('glow', true);
          await new Promise(r => setTimeout(r, 400));
          return JSON.stringify({ missing, extra, noUnsub, fired, afterUnsub: hits, droppedNotif, notifDom });
        })()`));
        const preloadChecks = {
          apiComplete: apiRes.missing.length === 0,
          noExtraApis: apiRes.extra.length === 0,
          unsubFunctions: apiRes.noUnsub.length === 0,
          broadcastFired: apiRes.fired === 1,
          unsubscribeStops: apiRes.afterUnsub === 1,
          notificationsRemoved: apiRes.droppedNotif.length === 0 && apiRes.notifDom.length === 0,
        };
        const preloadResult = { ...apiRes, checks: preloadChecks, all: Object.values(preloadChecks).every(Boolean) };
        console.log('[smoke-sec] preload', JSON.stringify(preloadResult));
        recordSmokeChecks(preloadResult);
        shell.openPath = realOpenPath;
        shell.openExternal = realOpenExternal;
        console.warn = realWarn;
        console.log('[smoke] security done');
        quitSmoke(app);
      } catch (e) { console.error('[smoke] security failed', e); quitSmoke(app, true); }
    }, 9000);
  } else if (process.env.SMOKE_TEST && process.env.SMOKE_WINDOW_CLOSE) {
    // 关窗回归：桌面层是常驻窗口，Alt+F4 / win.close() 必须收敛为最小化而不是销毁窗口
    // （销毁会让进程变成僵尸：托盘与快捷键失效、任务栏仍隐藏、PowerShell 常驻）；真正退出仍须能退出。
    const js = (c) => win.webContents.executeJavaScript(c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    setTimeout(async () => {
      const checks = {};
      try {
        await wait(600);
        checks.beforeVisible = win.isVisible() && !win.isDestroyed();
        win.close(); // 等价于系统关窗（Alt+F4 / 任务栏关闭）
        await wait(500);
        checks.closeKeepsWindow = !win.isDestroyed();
        checks.closeMinimizes = win.isMinimized();
        win.restore(); win.show(); // 托盘「显示 MateTV 桌面」/ 快捷键同路径
        await wait(500);
        checks.restorable = !win.isDestroyed() && win.isVisible() && !win.isMinimized();
        checks.rendererAlive = (await js('!!document.querySelector("#home-row")')) === true;
        const result = { ...checks, all: Object.values(checks).every(Boolean) };
        console.log('[smoke] window-close-checks', JSON.stringify(result));
        recordSmokeChecks(result);
        if (!result.all) { quitSmoke(app, true); return; }
        // 真正退出必须不被 close 拦截：能退出即进程结束；4s 内没退出说明被拦住，判失败
        app.quit();
        setTimeout(() => { console.error('[smoke] window-close: app.quit() was blocked'); app.exit(3); }, 4000);
      } catch (e) { console.error('[smoke] window-close failed', e); quitSmoke(app, true); }
    }, 2600);
  } else if (process.env.SMOKE_TEST) {
    const pagesBefore = JSON.stringify(config.pages || []);
    const click = (fx, fy) => {
      const { width, height } = screen.getPrimaryDisplay().size;
      const x = Math.round(width * fx), y = Math.round(height * fy);
      win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
      win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    };
    const drag = (fx1, fx2, fy) => {
      const { width, height } = screen.getPrimaryDisplay().size;
      const y = Math.round(height * fy);
      const x1 = Math.round(width * fx1), x2 = Math.round(width * fx2);
      win.webContents.sendInputEvent({ type: 'mouseMove', x: x1, y });
      win.webContents.sendInputEvent({ type: 'mouseDown', x: x1, y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseMove', x: x2, y });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: x2, y, button: 'left', clickCount: 1 });
    };
    setTimeout(async () => { try { await captureFresh(win, undefined, smokeShotPath('preview-home.png')); } catch (e) {} }, 8000);
    setTimeout(() => drag(0.5, 0.2, 0.78), 11000); // 左滑 → 下一页
    setTimeout(() => drag(0.2, 0.5, 0.78), 12000); // 右滑 → 回首页
    setTimeout(() => win.focus(), 13000); // 真实激活路径
    setTimeout(() => click(0.03, 0.5), 14000); // 点左侧空白壁纸（不触发卡片；全部应用由下方 Dock 末键打开）
    setTimeout(() => {
      win.webContents.executeJavaScript(
        "const i=document.querySelector('#drawer-search'); i.value='QQ'; i.dispatchEvent(new Event('input')); true"
      ).catch(() => {});
    }, 17000); // 抽屉搜索过滤
    setTimeout(() => {
      win.webContents.executeJavaScript("document.querySelectorAll('#scene-bar .scene-dot')[0].click(); document.querySelectorAll('#dock-freq .dock-item')[document.querySelectorAll('#dock-freq .dock-item').length-1].click(); true");
    }, 18500); // 强制回首页开抽屉（排除真实手势干扰）
    setTimeout(async () => {
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(smokeShotPath('preview-drawer.png'), img.toPNG());
      } catch (e) { console.error(e); }
    }, 19000); // 抽屉开着的状态
    setTimeout(async () => {
      const r = await win.webContents.executeJavaScript(
        "JSON.parse(JSON.stringify(document.querySelector('#drawer-close').getBoundingClientRect()))"
      ).catch(() => null);
      const cx = r ? Math.round(r.x + r.width / 2) : 0, cy = r ? Math.round(r.y + r.height / 2) : 0;
      win.webContents.sendInputEvent({ type: 'mouseMove', x: cx, y: cy });
      win.webContents.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'left', clickCount: 1 });
    }, 20000); // 点关闭按钮
    setTimeout(() => win.blur(), 21000); // 失焦沉底路径
    setTimeout(() => { win.webContents.executeJavaScript("document.querySelector('#btn-settings').click(); true").catch(() => {}); }, 21500); // 齿轮 → 设置面板
    setTimeout(async () => {
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(smokeShotPath('preview-control.png'), img.toPNG());
      } catch (e) { console.error(e); }
    }, 22000);
    setTimeout(() => { win.webContents.executeJavaScript("document.querySelector('#cc-app-settings').click(); true").catch(() => {}); }, 22300);
    setTimeout(async () => {
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(smokeShotPath('preview-settings.png'), img.toPNG());
      } catch (e) { console.error(e); }
    }, 23000);
    setTimeout(async () => {
      const r = await win.webContents.executeJavaScript(
        "JSON.parse(JSON.stringify(document.querySelector('#settings-close').getBoundingClientRect()))"
      ).catch(() => null);
      const cx = r ? Math.round(r.x + r.width / 2) : 0, cy = r ? Math.round(r.y + r.height / 2) : 0;
      win.webContents.sendInputEvent({ type: 'mouseMove', x: cx, y: cy });
      win.webContents.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'left', clickCount: 1 });
    }, 24000);
    setTimeout(async () => {
      const r = await win.webContents.executeJavaScript(
        "JSON.parse(JSON.stringify(document.querySelector('#scene-add').getBoundingClientRect()))"
      ).catch(() => null);
      const cx = r ? Math.round(r.x + r.width / 2) : 0, cy = r ? Math.round(r.y + r.height / 2) : 0;
      win.webContents.sendInputEvent({ type: 'mouseMove', x: cx, y: cy });
      win.webContents.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'left', clickCount: 1 });
    }, 24300); // 新建拓展页
    setTimeout(async () => {
      try { await captureFresh(win, undefined, smokeShotPath('preview-ext.png')); }
      catch (e) { console.error(e); }
    }, 25000);
    setTimeout(() => { config.pages = JSON.parse(pagesBefore); saveConfig(config); }, 25500);
    setTimeout(async () => {
      try {
        await captureFresh(win, undefined, smokeShotPath('preview.png'));
        console.log('[smoke] previews saved');
      } catch (e) { console.error('[smoke] capture failed', e); }
      console.log('[smoke] done');
      app.quit();
    }, 26000);
  }
}

module.exports = { startSmoke, onIconsReady };
