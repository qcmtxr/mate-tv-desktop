'use strict';
// 冒烟自检台：仅在 SMOKE_TEST=1 时由 main.js 动态加载；生产打包 build.files 不含本目录
// 场景分支的执行顺序、SMOKE_* 名称、截图文件名与抽离前完全一致
const fs = require('fs');
const path = require('path');

let ctx = null;                // main.js 注入的运行时上下文
let iconsReadyPending = false;

// 冒烟截图落盘目录：源码运行写仓库根（便于文档引用）；打包(asar)运行 appRoot 只读，改写 userData
function shotPath(c, name) {
  return path.join(c.appRoot.includes('app.asar') ? c.app.getPath('userData') : c.appRoot, name);
}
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
        // 输入法组词期间的 Enter 不触发结果；组词结束后 Enter 直达首项（桌面设置 → 设置面板）
        console.log('[smoke] search-ime-enter', await js(`(() => {
          const i = document.querySelector('#search-input'); i.value = '桌面设置'; i.dispatchEvent(new Event('input', { bubbles: true }));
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
          const q = [...document.querySelectorAll('#search-body .search-quick')].find(b => b.textContent.includes('桌面设置'));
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
          playMode: q('#music-play').dataset.mode, progressShown: !prog.hidden,
          indeterminate: prog.classList.contains('is-indeterminate'),
          time: q('#music-time').textContent, width: q('#music-progress-fill').style.width,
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
          elapsedOnly: toSec(st0.time) >= 0 && parseFloat(st0.width) === 0 && st0.ariaText === st0.time,
          ticking: toSec(st1.time) === toSec(t0) + 2 && parseFloat(st1.width) === 0 && st1.cls === st0.cls,
          pauseFreezes: stPaused.tag === '已暂停' && stPaused.playMode === 'play' && stHold.time === stPaused.time,
          resumeContinues: toSec(stResume.time) > toSec(stHold.time) || (toSec(stResume.time) === 0 && stResume.time !== stHold.time),
          nextResets: stNext.name === '第二首测试曲' && toSec(stNext.time) >= 0 && toSec(stNext.time) <= 1 && stNext.indeterminate === true,
          noLyrics: st0.hasLyrics === false,
        };
        const failed = Object.keys(checks).filter(k => !checks[k]);
        console.log('[smoke] no-timeline-checks', JSON.stringify({ ...checks, all: failed.length === 0, failed }));
        console.log('[smoke] no-timeline done');
        app.quit();
      } catch (e) { console.error('[smoke] no-timeline failed', e); app.quit(); }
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
          barWidth: q('#music-progress-fill').style.width, time: q('#music-time').textContent,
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
        checks.coverWithLyrics = stReady.cardW === 502 && stReady.cardH === 238 && stReady.hasLyrics === true && stReady.lyricsShown === true
          && stReady.coverShown === true && stReady.artDisplay !== 'none' && stReady.metaDisplay !== 'none'
          && stReady.curFont === '17px' && stReady.curWeight === '700' && stReady.visibleCount === 3 && stReady.noMask === true;
        checks.estimatedProgress = stReady.progressShown === true && stReady.time.includes('/ 3:33') && parseFloat(stReady.barWidth) > 0;
        await capCard('preview-music-media-playing.png');
        await capCard(plainMode ? 'preview-music-lyrics-plain.png' : 'preview-music-lyrics.png');
        if (plainMode) {
          checks.plainLyrics = stReady.mode === 'plain' && stReady.visibleCount === 3 && stReady.prevText !== '' && stReady.nextText !== ''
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
        console.log('[smoke] lyrics-checks', JSON.stringify({ plainMode, ...checks, all: failedKeys.length === 0, failed: failedKeys }));
        console.log('[smoke] lyrics done');
        app.quit();
      } catch (e) { console.error('[smoke] lyrics failed', e); app.quit(); }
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
    const state = async (tag) => console.log(`[smoke] ${tag}`, await js(`(() => {
      const q = (s) => document.querySelector(s);
      const card = q('#home-music');
      const cover = q('#music-cover'), neutral = q('#music-neutral'), ico = q('#music-app-icon');
      const name = q('#music-name'), sub = q('#music-sub');
      const nameCs = getComputedStyle(name), subCs = getComputedStyle(sub);
      const bar = q('#music-bar'), fill = q('#music-progress-fill'), timeEl = q('#music-time'), tagEl = q('#music-tag');
      const icoBox = ico && !ico.hidden ? ico.getBoundingClientRect() : null;
      const time = timeEl.textContent, width = fill.style.width;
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
        fillBg: getComputedStyle(fill).backgroundImage.slice(0, 40),
        wallLight: document.body.classList.contains('wall-light'),
        scrim: (() => { const c = getComputedStyle(card, '::after'); return c.content + ' ' + c.height + ' ' + c.backgroundImage.replace(/\s+/g, ' ').slice(0, 90); })(),
        cardRect: (() => { const r = card.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(','); })(),
        checks: {
          singleLine: nameCs.whiteSpace === 'nowrap' && subCs.whiteSpace === 'nowrap',
          timeFmt: /^\\d+:\\d{2} \\/ \\d+:\\d{2}$/.test(time),
          widthPct: /^\\d+(\\.\\d+)?%$/.test(width),
          mediaShownExclusive: card.classList.contains('is-active') ? (!cover.hidden !== !neutral.hidden) : true,
        },
        aria: card.getAttribute('aria-label'),
      });
    })()`));
    setTimeout(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      try {
        const ignoreOnce = !!process.env.SMOKE_MEDIA_IGNORE_ONCE;
        await state('playing');
        await capVariants('preview-music-media-playing.png');
        // 进度增量：等待至少一次 1Hz progress，只允许宽度/时间变化，封面与歌名节点必须原样保留
        await js("(() => { window.__mcProbe = { cover: document.querySelector('#music-cover'), name: document.querySelector('#music-name'), time: document.querySelector('#music-time').textContent, width: document.querySelector('#music-progress-fill').style.width }; return true; })()");
        await wait(1250);
        console.log('[smoke] progress-tick', await js(`(() => {
          const p = window.__mcProbe, c = document.querySelector('#music-cover'), n = document.querySelector('#music-name');
          const t = document.querySelector('#music-time').textContent, w = document.querySelector('#music-progress-fill').style.width;
          return JSON.stringify({ sameCoverNode: p.cover === c, sameNameNode: p.name === n, timeBefore: p.time, timeAfter: t, widthBefore: p.width, widthAfter: w, changed: p.time !== t && p.width !== w });
        })()`));
        console.log('[smoke] action pause', await js("(() => { document.querySelector('#music-play').click(); return 'clicked'; })()"));
        await wait(350);
        await state('toggle-optimistic'); // 乐观更新：应显示「已暂停」
        if (ignoreOnce) {
          await wait(1600);
          await state('toggle-reconciled'); // 播放器未响应：超时后用主进程真实状态纠正回「播放中」
          console.log('[smoke] media done'); app.quit(); return;
        }
        await capVariants('preview-music-media-paused.png');
        console.log('[smoke] action next', await js("(() => { document.querySelector('#music-next').click(); return 'clicked'; })()"));
        await wait(450);
        await state('next'); await capVariants('preview-music-media-next.png');
        console.log('[smoke] action toggle', await js("(() => { document.querySelector('#music-play').click(); return 'clicked'; })()"));
        await wait(450);
        await state('toggled');
        console.log('[smoke] media done'); app.quit();
      } catch (e) { console.error('[smoke] media failed', e); app.quit(); }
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
    const snap = async () => JSON.parse(await js(`(() => {
      const q = (s) => document.querySelector(s), row = q('#home-row');
      const video = q('#home-video'), folder = q('#home-folder');
      return JSON.stringify({
        order: [...row.children].map(e => e.id).join(','),
        types: [...row.children].map(e => e.dataset.cardType || '').join(','),
        cols: getComputedStyle(row).gridTemplateColumns.split(' ').filter(Boolean).length,
        folderTitle: folder ? folder.querySelector('.hf-title')?.textContent || '' : '',
        folderCount: folder ? folder.querySelector('.hf-count')?.textContent || '' : '',
        videoTitle: video ? video.querySelector('.hf-title')?.textContent || '' : '',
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
        const checks = {
          initial: s0.order === 'home-music,home-video,home-folder' && s0.cols === 4 && s0.musicW === 502 && s0.videoTitle === '影视' && s0.folderTitle === '常用' && Array.isArray(c0) && c0.length === 3,
          menuRemoved: menu.open && menu.items.some(t => t.includes('删除卡片')),
          removed: s1.order === 'home-music,home-video' && s1.cols === 3 && Array.isArray(c1) && c1.length === 2,
          restored: s2.order === 'home-music,home-video,home-folder' && s2.cols === 4 && Array.isArray(c2) && c2.length === 3,
        };
        const failed = Object.keys(checks).filter(k => !checks[k]);
        console.log('[smoke] layout-state', JSON.stringify({ s0, c0: c0 && c0.map(c => c.id), s1, c1: c1 && c1.map(c => c.id), s2, c2: c2 && c2.map(c => c.id), menuItems: menu.items.length }));
        console.log('[smoke] layout-checks', JSON.stringify({ ...checks, all: failed.length === 0, failed }));
        console.log('[smoke] layout done');
        app.quit();
      } catch (e) { console.error('[smoke] layout failed', e); app.quit(); }
    }, 2600);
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
        console.log('[smoke-sec] launch-checks', JSON.stringify({
          illegalRejected: launchRes.drivePath === false && launchRes.https === false && launchRes.fileUri === false && launchRes.custom === false && launchRes.notString === false,
          illegalNoShell: !calls.some(c => /smoke-marker|example\.com|calc\.exe|evilcmd/.test(String(c.arg))),
          drivePathTreatedAsPath: blocked.some(w => w.includes('blocked path not in app scan')),
          schemeRejected: blocked.some(w => w.includes('blocked uri scheme: https:')),
          scannedPathAllowed: !!sample && launchRes.scanned !== false && calls.some(c => c.fn === 'openPath' && c.arg === samplePath),
          msSettingsAllowed: launchRes.msSettings !== false && calls.some(c => c.fn === 'openExternal' && c.arg === 'ms-settings:bluetooth'),
        }));
        // ② window.open 不得产生新窗口
        const openRes = JSON.parse(await js(`(() => {
          let opened = false;
          try { opened = !!window.open('about:blank', '_blank'); } catch (e) { opened = 'threw:' + e.message; }
          return JSON.stringify({ opened });
        })()`));
        const winCount = BrowserWindow.getAllWindows().length;
        console.log('[smoke-sec] window', JSON.stringify(Object.assign({}, openRes, { winCount })));
        // ③ 非法 settings / pages / 通知 / 使用记录 / 音量亮度：必须被忽略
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
          await d.pushNotification({ type: 'evil-type', text: 'bad\u0000text' });
          await d.pushNotification({ type: 'info', text: 'x'.repeat(9999) });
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
        const notif = after.notifications || [];
        const usageKeys = Object.keys(after.usage || {});
        console.log('[smoke-sec] config', JSON.stringify({
          pagesUnchanged: JSON.stringify(before.pages) === JSON.stringify(after.pages),
          fullscreenUnchanged: before.fullscreen === after.fullscreen,
          dockUnchanged: JSON.stringify(before.dockApps) === JSON.stringify(after.dockApps),
          lastPageUnchanged: before.lastPage === after.lastPage,
          badType: notif.some(n => n.type === 'evil-type'),
          ctrlText: notif.some(n => /[\u0000-\u001f]/.test(n.text || '')),
          tooLong: notif.some(n => (n.text || '').length > 512),
          schemeUsage: usageKeys.some(k => /^[a-z][a-z0-9+.-]+:/i.test(k)),
          settingsSame: JSON.stringify(cfgRes.before) === JSON.stringify(cfgRes.after),
          lyricsBadEmpty: cfgRes.lyricsBad === true,
          lyricsLongEmpty: cfgRes.lyricsLong === true,
          layoutInvalidIgnored: cfgRes.layoutInvalidIgnored === true,
        }));
        // ④ preload API 面完整 + 退订后不再回调
        const apiRes = JSON.parse(await js(`(async () => {
          const d = window.desktop;
          const expect = ${JSON.stringify(["getConfig","getApps","getIcons","launchApp","openPictures","openVideos","openMusic","getDeviceInfo","getNetworkInfo","getQuickState","onQuickState","setVolume","setBrightness","pushNotification","getNotifications","clearNotifications","markNotificationsRead","onNotificationsChanged","recordUsage","getUsage","removeUsage","onUsageChanged","onOpenSettings","getDisplayInfo","onDisplayChanged","onGlassChanged","getSettings","setSetting","clearWallpaper","onSettingsChanged","showOriginalDesktop","setPages","copyText","editAction","pickWallpaper","getWallpaperData","onWallpaperChanged","onIconsReady","getMediaState","onMediaState","mediaCommand","getLyrics"])};
          const missing = expect.filter(k => typeof d[k] !== 'function');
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
          return JSON.stringify({ missing, noUnsub, fired, afterUnsub: hits });
        })()`));
        console.log('[smoke-sec] preload', JSON.stringify(apiRes));
        shell.openPath = realOpenPath;
        shell.openExternal = realOpenExternal;
        console.warn = realWarn;
        console.log('[smoke] security done');
        app.quit();
      } catch (e) { console.error('[smoke] security failed', e); app.quit(); }
    }, 9000);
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
