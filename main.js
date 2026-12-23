// MateTV Desktop - 主进程（单窗口 launcher 架构）
// 一个不透明窗口置于普通窗口 Z 序最底：壁纸自绘、卡片/Dock 直接可点击；
// 所有应用窗口在其之上；Win+D / 托盘可回原桌面。无透明合成、无点击穿透状态机。
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, screen, shell, nativeImage, globalShortcut, powerMonitor, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const {
  createConfig, SETTING_BOOL, SETTING_INT, SETTING_LIST,
  MAX_PATH_LEN, MAX_NAME_LEN,
  isStr, clampInt, stripCtrl, validPathList, sanitizePages, sanitizeHomeLayout,
  fullscreenOn: isFullscreen, currentSettings: buildSettings,
} = require('./main/config');
const { createWin32 } = require('./main/win32');
const { createMedia } = require('./main/media');
const { createApps } = require('./main/apps');
const { createSystem } = require('./main/system');
const { createLyrics } = require('./main/lyrics');
const { createHelper } = require('./main/helper');

// 壁纸经自定义协议流式加载（注册必须在 app ready 之前）
protocol.registerSchemesAsPrivileged([
  { scheme: 'matetv-wallpaper', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  { scheme: 'matetv-icon', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);
const ICON_SCHEME = 'matetv-icon';

// 底层分辨率 = 屏幕原生像素：关掉 Chromium 的 DPI 缩放后，Electron 的 screen 模块随之返回
// 原生尺寸（1920×1080 而非 1536×864 DIP），渲染层 dpr=1、视口即物理像素——
// 主进程与渲染层整条链路都跑在物理像素上，布局不再经过任何 DIP 换算
app.commandLine.appendSwitch('force-device-scale-factor', '1');
// 冒烟自检：窗口按设计常驻 Z 序底部，容易被终端/浏览器遮挡触发 Chromium 遮挡降频
// （800ms 长按定时器被节流、capturePage 拿到旧合成帧）。仅 SMOKE_TEST 关闭遮挡降频与后台节流。
if (process.env.SMOKE_TEST) {
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}

// ---------- 配置（详见 main/config.js） ----------
const configStore = createConfig(app);
const { config, saveConfig } = configStore;
// 通知中心已移除：清掉旧版本写入 config.json 的 notifications / notifRead 残留字段
if ('notifications' in config || 'notifRead' in config) {
  delete config.notifications;
  delete config.notifRead;
  saveConfig();
}
const fullscreenOn = () => isFullscreen(config);
// 任务栏原始状态首次读取后立刻落盘：强杀/崩溃后重启仍按原值还原，
// 不会把被改坏的当前系统状态误当成原始值
function taskbarBaseline(current) {
  if (typeof config.taskbarOriginalState !== 'number') {
    config.taskbarOriginalState = current;
    configStore.writeConfigNow();
  }
  return config.taskbarOriginalState;
}

// 冒烟自检台：仅 SMOKE_TEST 时按需加载；生产打包的 build.files 不含 smoke/ 目录，require 失败也不影响启动
let smoke = null;
function getSmoke() {
  if (smoke) return smoke;
  if (!process.env.SMOKE_TEST) return null;
  try { smoke = require('./smoke'); }
  catch (e) { console.error('[smoke] harness load failed:', e.message); }
  return smoke;
}

// ---------- 窗口 ----------
let win = null;
let tray = null;
// 真正退出中（app.quit / 托盘「退出」）：此时允许窗口真正关闭；其余时候关窗一律收敛为最小化
let quitting = false;
// Win32 置底/铺屏/任务栏/显示信息（详见 main/win32.js；窗口创建仍在本文件）
const win32 = createWin32({ screen, getWindow: () => win, isFullscreen: fullscreenOn, getTaskbarBaseline: taskbarBaseline });
const { sendToBottom, fillScreen, displayInfo, setTaskbarAutoHide, resizeAll, applyFullscreen, activateRunningWindow } = win32;

// ---------- IPC 安全边界 ----------
// 渲染层只能通过 preload 白名单与主进程通信；主进程侧再做一层来源与参数校验：
// 1) 只接受本窗口渲染进程、且 frame 指向本地 renderer/index.html（允许 smoke query）的调用；
// 2) 所有入参按类型/白名单校验，非法值一律忽略，不落盘、不广播、不执行。
const RENDERER_INDEX = path.join(__dirname, 'renderer', 'index.html');
const ALLOWED_URI_SCHEMES = ['ms-settings:'];        // 渲染层实际只用到 Windows 设置

// 本地 index.html 的 URL（file://，允许 ?smoke=1）；其余路径/协议一律不认
function isLocalIndexUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'file:') return false;
    for (const [k, v] of u.searchParams) if (k !== 'smoke' || v !== '1') return false;
    const p = decodeURIComponent(u.pathname).replace(/^\/([a-zA-Z]:)/, '$1');
    return path.normalize(p) === path.normalize(RENDERER_INDEX);
  } catch { return false; }
}
function trustedSender(event) {
  if (!win || win.isDestroyed()) return false;
  if (event.sender !== win.webContents) return false;
  try { return !!event.senderFrame && isLocalIndexUrl(event.senderFrame.url); } catch { return false; }
}
// 统一包装：非受信来源直接拒绝，业务逻辑根本不会被触达
function safeHandle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trustedSender(event)) { console.warn('[ipc] rejected ' + channel); return undefined; }
    return handler(event, ...args);
  });
}


// 多尺寸 ICO：高 DPI 下系统可选 16/24/32/48/256 原生帧，不再把 32px 位图放大
let cachedAppIcon = null;
function appIcon() {
  if (!cachedAppIcon) {
    const ico = path.join(__dirname, 'assets', 'tray.ico');
    const png = path.join(__dirname, 'assets', 'tray.png');
    cachedAppIcon = nativeImage.createFromPath(fs.existsSync(ico) ? ico : png);
  }
  return cachedAppIcon;
}

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().size;
  win = new BrowserWindow({
    x: 0, y: 0, width, height,
    // thickFrame 默认 true 会保留 WS_THICKFRAME 的不可见缩放边框：窗口外框比客户区
    // 多出 1px（实测 0,0,1920,1080 → DWM -1,0,1921,1081），顶边/左右各露一条桌面；
    // 且带框窗口被 DWM 按 DWMWCP_ROUND 裁圆角，四角同样露底。关掉后窗口=DWM 可视区，
    // DWM 也不再圆角（cornerPref 读回 DONOTROUND），整屏无缝隙。
    frame: false, transparent: false, backgroundColor: '#0b0b16', thickFrame: false,
    icon: appIcon(),
    skipTaskbar: true, resizable: false, movable: false,
    minimizable: true, maximizable: false, fullscreenable: false,
    show: false,
    // sandbox: true：渲染进程不挂 Node，只能经 preload 的 contextBridge 白名单与主进程通信
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // 桌面是单窗口应用：禁止开新窗、禁止页面跳转到外部地址、默认拒绝一切权限请求
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!isLocalIndexUrl(url)) e.preventDefault(); });
  win.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), {
    query: process.env.SMOKE_TEST ? { smoke: '1' } : {},
  });
  win.once('ready-to-show', () => {
    fillScreen();
    sendToBottom();
    win.show();
    console.log('[desktop] launcher at bottom z-order');
  });
  // 离开（焦点给应用窗口）时沉回底层；使用中不抢 Z 序，避免激活-置底消息打架
  win.on('blur', sendToBottom);
  // 点击桌面激活后立即沉底，否则桌面窗口会盖住其他应用窗口（如浏览器）
  win.on('focus', sendToBottom);
  // 兜底：渲染进程若失去响应自动恢复；限制重载次数，避免卡死页循环重载
  let unresponsiveReloads = 0;
  win.on('unresponsive', () => {
    if (unresponsiveReloads >= 2) {
      console.error('[desktop] renderer unresponsive repeatedly, giving up reload');
      return;
    }
    unresponsiveReloads += 1;
    console.log('[desktop] renderer unresponsive, reloading');
    win.webContents.reload();
  });
  win.webContents.on('did-finish-load', () => { unresponsiveReloads = 0; });
  // 桌面层是常驻窗口：Alt+F4 / 任务栏关闭不能销毁窗口（否则进程变成僵尸：托盘失效、任务栏仍隐藏、
  // PowerShell 常驻），统一收敛为最小化；真正退出走托盘「退出」或 app.quit()（before-quit 置位 quitting）
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    if (!win.isMinimized()) win.minimize();
  });
  win.on('closed', () => { win = null; });
}

safeHandle('get-display-info', displayInfo);

// ---------- 托盘 ----------
function currentSettings() {
  return buildSettings(config, app.getLoginItemSettings().openAtLogin);
}
function setSetting(key, val) {
  // 参数校验：按 key 分组白名单，非法值直接忽略（不落盘、不广播、不改托盘）
  if (SETTING_BOOL.has(key)) {
    if (typeof val !== 'boolean') return currentSettings();
    // 自启只写登录项（不落盘 config）：必须继续走下方统一收尾，
    // 否则设置面板收不到 settings-changed、托盘勾选也不刷新
    if (key === 'autostart') app.setLoginItemSettings({ openAtLogin: val });
    else if (key === 'fullscreen') { config.fullscreen = val; delete config.hideTaskbar; saveConfig(config); applyFullscreen(); }
    else { config[key] = val; saveConfig(config); }
  } else if (SETTING_INT.has(key)) {
    const n = clampInt(val, 0, 1024);
    if (n === null) return currentSettings();
    config[key] = n;
    saveConfig(config);
  } else if (SETTING_LIST.has(key)) {
    const list = validPathList(val);
    if (list === undefined) return currentSettings();
    config[key] = list;
    saveConfig(config);
  } else if (key === 'homeLayout') {
    const layout = sanitizeHomeLayout(val);
    if (layout === null) return currentSettings();
    config.homeLayout = layout;
    saveConfig(config);
  } else {
    return currentSettings(); // 未知 key：忽略
  }
  // 切页是高频操作：只落盘，不广播 settings-changed、也不重建托盘菜单
  if (key === 'lastPage') return currentSettings();
  const s = currentSettings();
  win && win.webContents.send('settings-changed', s);
  refreshTrayMenu();
  return s;
}
safeHandle('get-settings', currentSettings);
safeHandle('set-setting', (_e, key, val) => setSetting(key, val));

// ---------- 内置壁纸：随包分发，首次启动复制到 userData ----------
const WALLPAPER_PRESETS = [
  { id: 'ridge-dusk', name: '暮色山脊', file: 'ridge-dusk.jpg' },
  { id: 'alpine-sunrise', name: '日照金山', file: 'alpine-sunrise.jpg' },
  { id: 'milky-way', name: '星河山峦', file: 'milky-way.jpg' },
  { id: 'alpine-river', name: '冰川河谷', file: 'alpine-river.jpg' },
  { id: 'huizhou-village', name: '徽州秋色', file: 'huizhou-village.jpg' },
];
const presetWallpaperDir = () => path.join(app.getPath('userData'), 'wallpapers');
const presetPath = (p) => path.join(presetWallpaperDir(), p.file);
function installPresetWallpapers() {
  const src = path.join(__dirname, 'assets', 'wallpapers');
  const dst = presetWallpaperDir();
  try { fs.mkdirSync(dst, { recursive: true }); } catch (e) { console.error('[wallpaper] preset dir failed', e.message); return; }
  for (const p of WALLPAPER_PRESETS) {
    const target = path.join(dst, p.file);
    if (fs.existsSync(target)) continue;
    try { fs.copyFileSync(path.join(src, p.file), target); }
    catch (e) { console.warn('[wallpaper] preset copy failed', p.id, e.message); }
  }
  // 首次启动用第一张内置壁纸作为桌面默认；自检保留原 SVG 默认，避免影响截图回归
  if (!process.env.SMOKE_TEST && !config.wallpaper) {
    const first = presetPath(WALLPAPER_PRESETS[0]);
    if (fs.existsSync(first)) { config.wallpaper = first; saveConfig(config); }
  }
}
safeHandle('get-wallpaper-presets', () => WALLPAPER_PRESETS.map((p) => {
  const pth = presetPath(p);
  if (!fs.existsSync(pth)) return null;
  const st = fs.statSync(pth);
  return { id: p.id, name: p.name, path: pth, url: `${WALLPAPER_SCHEME}://wp/?p=${encodeURIComponent(pth)}&v=${st.mtimeMs}` };
}).filter(Boolean));
safeHandle('set-wallpaper-preset', (_e, id) => {
  const p = WALLPAPER_PRESETS.find((x) => x.id === id);
  if (!p) return false;
  const pth = presetPath(p);
  if (!fs.existsSync(pth)) return false;
  config.wallpaper = pth;
  saveConfig(config);
  win && win.webContents.send('wallpaper-changed', pth);
  return true;
});
safeHandle('clear-wallpaper', () => {
  const first = presetPath(WALLPAPER_PRESETS[0]);
  if (fs.existsSync(first)) config.wallpaper = first;
  else delete config.wallpaper;
  saveConfig(config);
  win && win.webContents.send('wallpaper-changed', config.wallpaper || null);
});
safeHandle('show-original-desktop', () => { if (win) win.minimize(); });
safeHandle('quit', () => { app.quit(); });

// ---------- 拓展页持久化 ----------
safeHandle('set-pages', (_e, pages) => {
  const list = sanitizePages(pages);
  if (list === null) return; // 非法结构：整体忽略，不覆盖已有拓展页
  config.pages = list;
  saveConfig(config);
});
// 输入框右键编辑菜单（剪切 / 复制 / 粘贴 / 全选）：走 webContents 原生编辑命令，焦点元素由渲染层先还原
safeHandle('edit-action', (e, action) => {
  const wc = e.sender;
  if (['cut', 'copy', 'paste', 'selectAll'].includes(action)) wc[action]();
});

function refreshTrayMenu() {
  if (!tray) return;
  const s = currentSettings();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示 MateTV 桌面', click: () => { if (win) { win.restore(); win.show(); sendToBottom(); } } },
    { label: 'MateTV 设置', click: () => { if (win) { win.restore(); win.show(); win.webContents.send('open-settings'); } } },
    { label: '显示原桌面 (Win+D)', click: () => { if (win) win.minimize(); } },
    { label: '选择壁纸…', click: pickWallpaper },
    { label: '毛玻璃高斯模糊', type: 'checkbox', checked: s.glass, click: (mi) => setSetting('glass', mi.checked) },
    { label: '开机自启', type: 'checkbox', checked: s.autostart, click: (mi) => setSetting('autostart', mi.checked) },
    { type: 'separator' },
    { label: '退出', click: () => { app.quit(); } },
  ]));
}
function createTray() {
  tray = new Tray(appIcon());
  tray.setToolTip('MateTV Desktop');
  refreshTrayMenu();
}

async function pickWallpaper() {
  const r = await dialog.showOpenDialog({
    title: '选择壁纸',
    filters: [{ name: '图片/视频', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'webm'] }],
    properties: ['openFile'],
  });
  if (!r.canceled && r.filePaths[0]) {
    config.wallpaper = r.filePaths[0];
    saveConfig(config);
    win && win.webContents.send('wallpaper-changed', r.filePaths[0]);
  }
}

// ---------- IPC ----------
safeHandle('get-config', () => config);
safeHandle('pick-wallpaper', pickWallpaper);

// ---------- 应用扫描与图标（详见 main/apps.js） ----------
const apps = createApps({ app, getWindow: () => win, getSmoke, safeHandle, iconScheme: ICON_SCHEME });

safeHandle('launch-app', async (_e, appPath, name) => {
  if (!isStr(appPath) || !appPath) return false;
  // Windows 盘符路径（C:\...）是路径不是协议：先排除盘符，再按 URI 协议判
  const isDrivePath = /^[a-zA-Z]:[\\/]/.test(appPath);
  if (!isDrivePath) {
    const scheme = appPath.match(/^([a-z][a-z0-9+.-]+:)/i);
    if (scheme) {
      // 非文件 URI：只放行渲染层实际用到的 ms-settings:，其余协议一律拒绝
      if (!ALLOWED_URI_SCHEMES.includes(appPath.slice(0, scheme[1].length).toLowerCase())) {
        console.warn('[ipc] blocked uri scheme: ' + scheme[1]);
        return false;
      }
      return shell.openExternal(appPath);
    }
  }
  // 文件路径：必须命中开始菜单扫描结果，不再把任意路径交给 shell.openPath
  const hit = apps.scanApps().some(a => a.path.toLowerCase() === appPath.toLowerCase());
  if (!hit) {
    console.warn('[ipc] blocked path not in app scan: ' + appPath.slice(0, 120));
    return false;
  }
  // 已运行的浏览器被最小化时，shell.openPath(快捷方式) 可能再开一个新窗口/实例：
  // 先按快捷方式目标 exe 找到同进程的可见窗口，还原并置前；找不到才正常启动。
  const launchTarget = apps.launchTargetOf(appPath);
  const activated = launchTarget && activateRunningWindow(launchTarget);
  // 唤醒/启动后补一次置底，避免还原竞态下桌面盖住应用
  setTimeout(sendToBottom, 500);
  if (activated) return '';
  return shell.openPath(appPath);
});

safeHandle('open-music', () => {
  require('child_process').spawn('explorer.exe', ['shell:My Music'], { detached: true, stdio: 'ignore' }).unref();
});
safeHandle('get-device-info', () => ({ hostname: require('os').hostname(), username: require('os').userInfo().username }));
// 版本号由主进程给出：设置页页脚不再靠手写常量，避免与 package.json 漂移
safeHandle('get-version', () => app.getVersion());

// ---------- 系统通道与快捷状态（详见 main/system.js） ----------
const helper = createHelper({ appRoot: __dirname });
const system = createSystem({ getWindow: () => win, safeHandle, helper });

// ---------- 音乐卡：Windows SMTC 媒体会话（详见 main/media.js） ----------
const media = createMedia({ getWindow: () => win, safeHandle, pngEncode: apps.pngEncode, helper });

// ---------- 歌词：LRCLIB 匹配（详见 main/lyrics.js；仅主进程联网） ----------
createLyrics({ safeHandle, getConfig: () => config, version: app.getVersion() });

// ---------- 检查更新：设置面板手动触发（详见 main/update.js；仅主进程联网） ----------
require('./main/update').createUpdate({ safeHandle, version: app.getVersion(), getSmoke });

// ---------- 使用历史（Dock 右区=曾经用过的应用；系统 URI 跳转不计入） ----------
const isScheme = (p) => /^[a-z][a-z0-9+.-]+:/i.test(p);
if (config.usage) {
  for (const k of Object.keys(config.usage)) if (isScheme(k)) delete config.usage[k];
  saveConfig(config);
}
if ((!config.usage || !Object.keys(config.usage).length) && config.recent?.length) {
  config.usage = config.usage || {};
  // 旧 recent 没有时间戳：ts=0 仅用于迁移，界面不伪造“最近打开”时间
  for (const r of config.recent) if (!isScheme(r.path) && !config.usage[r.path]) config.usage[r.path] = { name: r.name, count: 1, ts: 0 };
  saveConfig(config);
}
// 旧 recent 字段迁移完即丢弃：使用历史现在只由 record-usage 维护，不再双写
if (config.recent) { delete config.recent; saveConfig(config); }
safeHandle('record-usage', (_e, u) => {
  if (!u || typeof u !== 'object') return;
  const p = u.path, n = u.name;
  if (!isStr(p) || !p || p.length > MAX_PATH_LEN) return;
  if (isScheme(p)) return; // 系统 URI 不计入使用历史
  const name = isStr(n) ? stripCtrl(n).slice(0, MAX_NAME_LEN) : '';
  config.usage = config.usage || {};
  const prev = config.usage[p];
  config.usage[p] = { name: name || (prev ? prev.name : ''), count: (prev ? prev.count : 0) + 1, ts: Date.now() };
  saveConfig(config);
  win && win.webContents.send('usage-changed');
});
safeHandle('get-usage', () => Object.entries(config.usage || {})
  .map(([path, u]) => ({ path, ...u }))
  .sort((a, b) => b.ts - a.ts)
  .slice(0, 12));
safeHandle('remove-usage', (_e, path) => {
  if (config.usage && config.usage[path]) {
    delete config.usage[path];
    saveConfig(config);
    win && win.webContents.send('usage-changed');
  }
});

// 壁纸元信息：真正的内容走 matetv-wallpaper:// 协议由 Chromium 流式直读，
// 不再 readFileSync + base64 + IPC 结构化克隆（视频可能上百 MB，×1.33 膨胀双份驻留内存）
const WALLPAPER_SCHEME = 'matetv-wallpaper';
function wallpaperMeta() {
  if (!config.wallpaper || !fs.existsSync(config.wallpaper)) return null;
  let st;
  try { st = fs.statSync(config.wallpaper); } catch { return null; }
  const ext = path.extname(config.wallpaper).toLowerCase();
  return {
    url: `${WALLPAPER_SCHEME}://wp/?p=${encodeURIComponent(config.wallpaper)}&v=${st.mtimeMs}`,
    isVideo: ext === '.mp4' || ext === '.webm',
  };
}
safeHandle('get-wallpaper-data', wallpaperMeta);

// ---------- 生命周期 ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { win.restore(); win.show(); sendToBottom(); } });
  app.whenReady().then(() => {
    installPresetWallpapers();
    // 自检强制清透态；SMOKE_KEEP_GLASS=1 保留启动配置（用于验证“启动即毛玻璃”的 GPU 路径）
    if (process.env.SMOKE_TEST && process.env.SMOKE_KEEP_GLASS !== '1') config.glass = false;
    // 冒烟测试绝不隐藏真实任务栏：工作区变化会让 Windows 重排桌面图标
    if (process.env.SMOKE_TEST) config.fullscreen = false;
    // 壁纸协议：流式响应 + ACAO（渲染层 <img/video crossorigin=anonymous> 画布取样需要）
    protocol.handle(WALLPAPER_SCHEME, async (req) => {
      try {
        const p = new URL(req.url).searchParams.get('p') || '';
        // 只暴露当前配置的壁纸文件，不开放任意路径读取
      if (!p) return new Response('forbidden', { status: 403 });
      const allowed = new Set([config.wallpaper, ...WALLPAPER_PRESETS.map(presetPath)].filter(Boolean).map((x) => path.normalize(x).toLowerCase()));
      if (!allowed.has(path.normalize(p).toLowerCase())) return new Response('forbidden', { status: 403 });
        const resp = await net.fetch(pathToFileURL(p).toString());
        const headers = new Headers(resp.headers);
        headers.set('Access-Control-Allow-Origin', '*');
        return new Response(resp.body, { status: resp.status, headers });
      } catch { return new Response('not found', { status: 404 }); }
    });
    // 图标协议：渲染层按需加载 PNG（启动时只传路径→URL 映射，不再全量 base64 IPC）
    // URL 里的 p 即内容地址（缓存文件名是 md5(算法版本|路径)，同 URL 内容永不改变），
    // 因此给 immutable 长缓存：Dock/首页局部重建时同一图标不再回源读盘 + 重新解码
    protocol.handle(ICON_SCHEME, async (req) => {
      try {
        const p = new URL(req.url).searchParams.get('p') || '';
        const cache = apps.iconCache;
        if (!cache || !cache.allowed.has(p.toLowerCase())) return new Response('forbidden', { status: 403 });
        const f = path.join(cache.dir, cache.idOf(p) + '.png');
        if (!fs.existsSync(f)) return new Response('not found', { status: 404 });
        const resp = await net.fetch(pathToFileURL(f).toString());
        return new Response(resp.body, { status: resp.status, headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable' } });
      } catch { return new Response('error', { status: 500 }); }
    });
    // 任务栏自动隐藏必须先于建窗：窗口按工作区尺寸创建，任务栏占位时会被钳到工作区高度，
    // 底部就铺不满；先切自动隐藏再建窗，画布才是完整的 1920×1080
    if (fullscreenOn()) setTaskbarAutoHide(true);
    createWindow();
    createTray();
    applyFullscreen(); // 跟随配置：全屏模式铺满整屏并使任务栏自动隐藏
    apps.extractIcons(apps.scanApps()).catch((e) => {
      console.error('[icons] extract crashed:', e);
      apps.abortIcons(); // 别让等待图标的渲染层挂住
    });
    system.bindWindow(win); // 快捷状态：首次采集延后 4s + 聚焦/失焦采集节拍
    media.start(); // 音乐卡：假数据进度或真实 SMTC（原生助手推送）
    screen.on('display-metrics-changed', resizeAll);
    powerMonitor.on('resume', resizeAll);
    if (!globalShortcut.register('CommandOrControl+Alt+M', () => { if (win) { win.restore(); win.show(); win.focus(); sendToBottom(); } })) {
      console.warn('[shortcut] failed to register CommandOrControl+Alt+M');
    }
    if (!globalShortcut.register('CommandOrControl+Alt+H', () => {
      if (!win) return;
      if (win.isMinimized() || !win.isVisible()) { win.restore(); win.show(); sendToBottom(); }
      else win.minimize();
    })) {
      console.warn('[shortcut] failed to register CommandOrControl+Alt+H');
    }

    // 冒烟自检场景：仅 SMOKE_TEST 时加载 smoke/ 模块，生产模式完全不加载
    const sm = getSmoke(); if (sm) sm.startSmoke({ app, win, config, saveConfig, smtc: media.smtc, MEDIA_MOCK: media.MEDIA_MOCK, appRoot: __dirname, screen, BrowserWindow, shell });
  });
  app.on('window-all-closed', () => { /* 常驻托盘 */ });
  app.on('before-quit', () => {
    quitting = true;
    system.kill();
    media.kill();
    helper.kill();
    setTaskbarAutoHide(false); // 退出必须把用户原来的任务栏状态还原
    configStore.flush();
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
}
