// MateTV Desktop - 主进程（单窗口 launcher 架构）
// 一个不透明窗口置于普通窗口 Z 序最底：壁纸自绘、卡片/Dock 直接可点击；
// 所有应用窗口在其之上；Win+D / 托盘可回原桌面。无透明合成、无点击穿透状态机。
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, screen, shell, nativeImage, globalShortcut, powerMonitor, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const koffi = require('koffi');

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

// ---------- Win32 ----------
const user32 = koffi.load('user32.dll');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(void* hwnd, void* after, int x, int y, int cx, int cy, uint32_t flags)');
// 隐藏任务栏用：FindWindowW 定位任务栏窗口，ShowWindow 切换显隐
const FindWindowW = user32.func('void* __stdcall FindWindowW(const wchar_t* cls, const wchar_t* name)');
const ShowWindow = user32.func('bool __stdcall ShowWindow(void* hwnd, int cmd)');
const SW_HIDE = 0, SW_SHOW = 5;
const HWND_BOTTOM = 1;
const SWP_NOACTIVATE = 0x0010, SWP_SHOWWINDOW = 0x0040, SWP_NOMOVE = 0x0001, SWP_NOSIZE = 0x0002;

// ---------- 配置 ----------
// 开发态与打包态共用同一 userData，壁纸/最近应用/图标缓存不丢；
// 自检可通过 SMOKE_USERDATA 指定独立目录：不打扰正在运行的真实实例，也不读写真实配置与图标缓存
if (process.env.SMOKE_TEST && process.env.SMOKE_USERDATA) app.setPath('userData', process.env.SMOKE_USERDATA);
else app.setPath('userData', path.join(app.getPath('appData'), 'mate-tv-desktop'));
const configPath = path.join(app.getPath('userData'), 'config.json');
function loadConfig() {
  try { return JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch { return {}; }
}
// 落盘合并：翻页/使用记录/通知是高频操作，150ms 防抖合批，退出前强制落盘（见 before-quit）
let saveTimer = null;
function saveConfig() { // 落盘统一写全局最新 config；调用方可继续传 config 作占位实参，函数不再声明形参
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; writeConfigNow(); }, 150);
}
function writeConfigNow() {
  const tmp = configPath + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
    fs.renameSync(tmp, configPath); // Node 在 Windows 上带 REPLACE_EXISTING，可直接覆盖
  } catch (e) { console.error('[config] save failed', e); }
}
let config = loadConfig();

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

// ---------- IPC 安全边界 ----------
// 渲染层只能通过 preload 白名单与主进程通信；主进程侧再做一层来源与参数校验：
// 1) 只接受本窗口渲染进程、且 frame 指向本地 renderer/index.html（允许 smoke query）的调用；
// 2) 所有入参按类型/白名单校验，非法值一律忽略，不落盘、不广播、不执行。
const RENDERER_INDEX = path.join(__dirname, 'renderer', 'index.html');
const ALLOWED_URI_SCHEMES = ['ms-settings:'];        // 渲染层实际只用到 Windows 设置
const NOTIF_TYPES = new Set(['launch', 'page', 'card', 'info', 'wall']);
const SETTING_BOOL = new Set(['fullscreen', 'glass', 'glow', 'aiAgent', 'autostart']);
const SETTING_INT = new Set(['lastPage', 'defaultScene']);
const SETTING_LIST = new Set(['removedCards', 'dockApps', 'folderApps', 'videoApps', 'musicApps']);
const MAX_PATH_LEN = 1024, MAX_NAME_LEN = 256, MAX_TEXT_LEN = 512, MAX_PAGES = 24, MAX_PAGE_APPS = 64;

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

// ---------- 入参校验 ----------
const isStr = (v) => typeof v === 'string';
const clampInt = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v)) ? Math.max(lo, Math.min(hi, Math.round(v))) : null;
const stripCtrl = (s) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim();
// 字符串数组或 null；非法返回 undefined（调用方忽略该设置）
function validPathList(v) {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length > 64) return undefined;
  const out = [];
  for (const p of v) {
    if (!isStr(p) || !p || p.length > MAX_PATH_LEN) return undefined;
    out.push(p);
  }
  return out;
}
// 拓展页：只保留已知字段，限制页数与字符串长度；非法返回 null（调用方忽略）
function sanitizePages(pages) {
  if (!Array.isArray(pages) || pages.length > MAX_PAGES) return null;
  const out = [];
  for (const p of pages) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
    const o = {};
    if (isStr(p.id)) o.id = p.id.slice(0, 64);
    if (isStr(p.name)) o.name = stripCtrl(p.name).slice(0, MAX_NAME_LEN);
    if (p.apps !== undefined) {
      if (!Array.isArray(p.apps) || p.apps.length > MAX_PAGE_APPS) return null;
      const apps = [];
      for (const a of p.apps) {
        if (!isStr(a) || !a || a.length > MAX_PATH_LEN) return null;
        apps.push(a);
      }
      o.apps = apps;
    }
    out.push(o);
  }
  return out;
}


// 多尺寸 ICO：高 DPI 下系统可选 16/24/32/48/256 原生帧，不再把 32px 位图放大
function appIcon() {
  const ico = path.join(__dirname, 'assets', 'tray.ico');
  const png = path.join(__dirname, 'assets', 'tray.png');
  return nativeImage.createFromPath(fs.existsSync(ico) ? ico : png);
}

function hwndOf(w) { return w.getNativeWindowHandle().readBigUInt64LE(0); }
function sendToBottom() {
  if (!win || win.isDestroyed()) return;
  SetWindowPos(hwndOf(win), HWND_BOTTOM, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE);
}

// 铺满整屏：窗口创建时会被系统按工作区钳制（1536×864 → 1542×819），
// setBounds 走 DIP 且能突破这个钳制，SetWindowPos 对被钳住的窗口无效——
// 实测 setBounds(1536×864) 后 contentSize 正好 1536×864（= 1920×1080 物理像素）
function fillScreen() {
  if (!win || win.isDestroyed()) return;
  const d = screen.getPrimaryDisplay();
  win.setBounds({ x: 0, y: 0, width: d.size.width, height: d.size.height });
  sendToBottom();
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
  win.on('closed', () => { win = null; });
}

function resizeAll() {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  fillScreen(); // 铺满整屏（含沉底）
  win.webContents.send('display-changed', displayInfo());
}

// 全屏模式：铺满整屏（覆盖任务栏区域）+ 隐藏任务栏。默认开启；
// 兼容旧配置键 hideTaskbar
function fullscreenOn() {
  if (typeof config.fullscreen === 'boolean') return config.fullscreen;
  if (typeof config.hideTaskbar === 'boolean') return config.hideTaskbar;
  return true;
}

function displayInfo() {
  const d = screen.getPrimaryDisplay();
  // --tb 只用于 Dock 的贴底偏移（全屏时任务栏藏起来 → 0，布局本体不依赖它）
  const taskbar = fullscreenOn() ? 0 : Math.max(0, d.size.height - d.workAreaSize.height);
  return { taskbar, width: d.size.width, height: d.size.height };
}

// ---------- 隐藏 Windows 任务栏 ----------
// Shell_TrayWnd = 主任务栏；Shell_SrayWnd = 副屏任务栏
function setTaskbarHidden(hidden) {
  for (const cls of ['Shell_TrayWnd', 'Shell_SrayWnd']) {
    const h = FindWindowW(cls, null);
    if (!h) continue;
    try { ShowWindow(h, hidden ? SW_HIDE : SW_SHOW); }
    catch (e) { console.error('[taskbar] show/hide failed', e); }
  }
}
function applyFullscreen() {
  setTaskbarHidden(fullscreenOn());
  // 工作区变化是异步的，等它生效后再铺屏并通知渲染层重排
  setTimeout(() => {
    fillScreen();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('display-changed', displayInfo());
  }, 300);
}
safeHandle('get-display-info', displayInfo);

// ---------- 托盘 ----------
function currentSettings() {
  return {
    glass: config.glass === true,
    glow: config.glow !== false,
    defaultScene: config.defaultScene || 'home',
    autostart: app.getLoginItemSettings().openAtLogin,
    fullscreen: fullscreenOn(),
    wallpaper: config.wallpaper || null,
    aiAgent: config.aiAgent || null,
    pages: config.pages || [],
    removedCards: config.removedCards || [],
    lastPage: config.lastPage || 0,
    dockApps: config.dockApps || null,
    folderApps: config.folderApps || null,
    videoApps: config.videoApps || null,
    musicApps: config.musicApps || null,
  };
}
function recordRecent(appPath, name) {
  if (!isStr(name) || !name) return;
  const recent = (config.recent || []).filter(r => r.path !== appPath);
  recent.unshift({ path: appPath, name: stripCtrl(name).slice(0, MAX_NAME_LEN) });
  config.recent = recent.slice(0, 4);
  saveConfig(config);
}

function setSetting(key, val) {
  // 参数校验：按 key 分组白名单，非法值直接忽略（不落盘、不广播、不改托盘）
  if (SETTING_BOOL.has(key)) {
    if (typeof val !== 'boolean') return currentSettings();
    if (key === 'autostart') { app.setLoginItemSettings({ openAtLogin: val }); return currentSettings(); }
    if (key === 'fullscreen') { config.fullscreen = val; delete config.hideTaskbar; saveConfig(config); applyFullscreen(); }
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
safeHandle('clear-wallpaper', () => {
  delete config.wallpaper;
  saveConfig(config);
  win && win.webContents.send('wallpaper-changed', null);
});
safeHandle('show-original-desktop', () => { if (win) win.minimize(); });

// ---------- 拓展页持久化 / 剪贴板 ----------
safeHandle('set-pages', (_e, pages) => {
  const list = sanitizePages(pages);
  if (list === null) return; // 非法结构：整体忽略，不覆盖已有拓展页
  config.pages = list;
  saveConfig(config);
});
safeHandle('copy-text', (_e, t) => {
  if (!isStr(t)) return;
  require('electron').clipboard.writeText(t.slice(0, 10000));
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
    { label: '桌面设置', click: () => { if (win) { win.restore(); win.show(); win.webContents.send('open-settings'); } } },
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

// 扫描开始菜单快捷方式
// 启动时主进程（图标提取）与渲染进程（应用列表）各要一次：结果缓存 5 分钟，避免重复遍历
let appScan = { at: 0, list: null };
function scanApps() {
  if (appScan.list && Date.now() - appScan.at < 5 * 60 * 1000) return appScan.list;
  const roots = [
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  ];
  const apps = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (e.name.toLowerCase().endsWith('.lnk')) {
        apps.push({ name: e.name.replace(/\.lnk$/i, ''), path: full });
      }
    }
  };
  roots.forEach(r => walk(r, 0));
  const seen = new Set();
  const list = apps.filter(a => {
    const k = a.name.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  appScan = { at: Date.now(), list };
  return list;
}
safeHandle('get-apps', () => scanApps());
// 图标提取可能几秒才完成：get-icons 等到提取结束再返回，渲染层因此不必依赖一次性的 icons-ready 广播
safeHandle('get-icons', async () => { await iconReady; return iconMap; });

// ---------- 应用图标：koffi 直调 Win32，全程零子进程 ----------
// PrivateExtractIconsW 直接取 256px jumbo 帧（拿不到退 48/32px），.lnk 目标用内置解析器解出；
// 解不出的再经 SHGetFileInfoW 让 shell 解析关联图标（.chm/.url/IDList→imageres 等），最后 shell 直取小尺寸兑底。
// HICON→GetDIBits→RGBA→PNG（zlib 手写编码）。缓存目录 icon-cache-v<算法版本>，文件名 md5(版本|路径)，改算法升版本即整体失效。
let iconMap = {}; // 路径→matetv-icon:// URL 映射（图标本体不再经 IPC base64 传输）
let iconReadyResolve = null;
const iconReady = new Promise((r) => { iconReadyResolve = r; }); // extractIcons 收尾时 resolve（含失败路径）
let iconCache = null; // { dir, idOf, allowed } — extractIcons 登记，matetv-icon 协议按需供图

const gdi32 = koffi.load('gdi32.dll');
const PrivateExtractIconsW = user32.func('int __stdcall PrivateExtractIconsW(const wchar_t *szFileName, int nIconIndex, int cxIcon, int cyIcon, void *phicon, void *piconid, uint32_t nIcons, uint32_t flags)');
const DestroyIcon = user32.func('bool __stdcall DestroyIcon(void *hIcon)');
const GetIconInfo = user32.func('bool __stdcall GetIconInfo(void *hIcon, void *piconinfo)');
const GetDCw = user32.func('void *__stdcall GetDC(void *hWnd)');
const ReleaseDCw = user32.func('int __stdcall ReleaseDC(void *hWnd, void *hDC)');
const GetDIBits = gdi32.func('int __stdcall GetDIBits(void *hDC, void *hbm, uint32_t start, uint32_t lines, void *bits, void *bmi, uint32_t usage)');
const DeleteObject = gdi32.func('bool __stdcall DeleteObject(void *obj)');
const shell32 = koffi.load('shell32.dll');
const kernel32 = koffi.load('kernel32.dll');
const SHGetFileInfoW = shell32.func('uintptr_t __stdcall SHGetFileInfoW(const wchar_t *pszPath, uint32_t dwFileAttributes, void *psfi, uint32_t cbFileInfo, uint32_t uFlags)');
const SHGetPathFromIDListW = shell32.func('bool __stdcall SHGetPathFromIDListW(void *pidl, void *pszPath)');
const SHGetFolderPathW = shell32.func('long __stdcall SHGetFolderPathW(void *hwnd, int csidl, void *hToken, uint32_t dwFlags, void *pszPath)');
const ExpandEnvironmentStringsW = kernel32.func('uint32_t __stdcall ExpandEnvironmentStringsW(const wchar_t *lpSrc, void *lpDst, uint32_t nSize)');
const advapi32 = koffi.load('advapi32.dll');
const RegGetValueW = advapi32.func('long __stdcall RegGetValueW(uintptr_t hkey, const wchar_t *lpSubKey, const wchar_t *lpValue, uint32_t dwFlags, void *pdwType, void *pvData, void *pcbData)');
const MultiByteToWideChar = kernel32.func('int __stdcall MultiByteToWideChar(uint32_t CodePage, uint32_t dwFlags, void *lpMultiByteStr, int cbMultiByte, void *lpWideCharStr, int cchWideChar)');
koffi.struct('ICONINFO', { fIcon: 'int32', xHotspot: 'uint32', yHotspot: 'uint32', hbmMask: 'void *', hbmColor: 'void *' });
koffi.struct('SHFILEINFOW', { hIcon: 'void *', iIcon: 'int32', dwAttributes: 'uint32', szDisplayName: 'uint16[260]', szTypeName: 'uint16[80]' });
koffi.struct('BMIH', { biSize: 'uint32', biWidth: 'int32', biHeight: 'int32', biPlanes: 'uint16', biBitCount: 'uint16', biCompression: 'uint32', biSizeImage: 'uint32', biXPelsPerMeter: 'int32', biYPelsPerMeter: 'int32', biClrUsed: 'uint32', biClrImportant: 'uint32' });

// ANSI 字节 → 系统代码页字符串（中文系统为 CP936/GBK）；API 失败退 latin1
function ansiToString(buf) {
  if (!buf || !buf.length) return '';
  try {
    const out = Buffer.alloc(buf.length * 2 + 2);
    const n = MultiByteToWideChar(0, 0, buf, buf.length, out, buf.length + 1);
    if (n > 0) return out.toString('utf16le', 0, n * 2).replace(/\u0000+$/, '');
  } catch { /* API 失败走 latin1 */ }
  return buf.toString('latin1');
}

// .lnk 解析：LinkInfo 本地目标路径（liFlags 的 IsUnicode 决定编码）+ 内嵌 IconLocation
// （StringData 的 ICON_LOCATION，声明式纯净图标资源，无快捷方式小箭头）+ LinkTargetIDList
// 原始 PIDL（IDList-only 快捷方式兜底用）。StringData 字符数有规范（cc 含结尾 null）与老
// 安装器（cc 不含 null 且不写结束符）两种写法，按「cc-1 位置是否为 u16 0」自适应区分。
function lnkInfo(p) {
  try {
    const b = fs.readFileSync(p);
    if (b.length < 0x4c || b.readUInt32LE(0) !== 0x4c) return null;
    const flags = b.readUInt32LE(0x14);
    const uni = !!(flags & 0x80);
    const r = { target: null, iconPath: null, iconIndex: 0, pidl: null };
    let off = 0x4c;
    if (flags & 0x1) { // LinkTargetIDList
      const n = b.readUInt16LE(off);
      r.pidl = Buffer.from(b.slice(off + 2, Math.min(off + 2 + n, b.length)));
      off += 2 + n;
    }
    if (flags & 0x2) { // LinkInfo：取本地目标路径，然后整块跳过
      try {
        const liFlags = b.readUInt32LE(off + 8);
        if (liFlags & 0x1) {
          const lbp = off + b.readUInt32LE(off + 16);
          let e = lbp, s;
          if (liFlags & 0x80) { while (e + 1 < b.length && b.readUInt16LE(e) !== 0) e += 2; s = b.toString('utf16le', lbp, e); }
          else { while (e < b.length && b[e] !== 0) e++; s = ansiToString(b.slice(lbp, e)); }
          if (s) r.target = s;
        }
      } catch { /* 目标解不出不致命，继续 IconLocation */ }
      off += b.readUInt32LE(off); // LinkInfoSize：整块跳过（包括网络路径分支）
    }
    const str = () => { // StringData 条目：规范 cc 含结尾 null；老写法 cc 不含 null 且无结束符
      const cc = b.readUInt16LE(off);
      if (cc === 0) { off += 2; return ''; }
      const body = off + 2;
      if (uni) {
        const hasNull = body + cc * 2 <= b.length && b.readUInt16LE(body + (cc - 1) * 2) === 0;
        const end = hasNull ? body + (cc - 1) * 2 : body + cc * 2;
        off = body + cc * 2;
        return b.toString('utf16le', body, end);
      }
      off = body + cc;
      return ansiToString(b.slice(body, body + cc));
    };
    if (flags & 0x4) str();   // NAME_STRING
    if (flags & 0x8) str();   // RELATIVE_PATH
    if (flags & 0x10) str();  // WORKING_DIR
    if (flags & 0x20) str();  // COMMAND_LINE_ARGUMENTS
    if (flags & 0x40) {       // ICON_LOCATION："路径[,索引]"；路径本身可能含逗号，整体存在优先
      const il = str();
      if (il) {
        const ci = il.lastIndexOf(',');
        const tail = ci > 0 ? il.slice(ci + 1) : '';
        const head = ci > 0 ? il.slice(0, ci) : il;
        if (ci > 0 && !fs.existsSync(head) && /^\d{1,3}$/.test(tail.trim())) { r.iconIndex = parseInt(tail.trim(), 10); r.iconPath = head; }
        else r.iconPath = il; // 整体当路径：含逗号的真实路径，或索引段由上层展开时再判
      }
    }
    return r;
  } catch { return null; }
}
// RGBA（自上而下）→ PNG：项目零依赖，zlib deflate + 手写 CRC/块
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function pngEncode(w, h, rgba) {
  const zlib = require('zlib');
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8bit RGBA
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'latin1');
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// HICON → PNG Buffer（返回前销毁 HICON）；失败返回 null。GetIconInfo→GetDIBits(32bpp 自上而下)→RGBA→PNG
function hiconToPng(hicon) {
  try {
    const iiBuf = Buffer.alloc(koffi.sizeof('ICONINFO'));
    if (!GetIconInfo(hicon, iiBuf)) return null;
    const ii = koffi.decode(iiBuf, 'ICONINFO');
    if (!ii.hbmColor || !Number(ii.hbmColor)) { if (ii.hbmMask && Number(ii.hbmMask)) DeleteObject(ii.hbmMask); return null; }
    const hdc = GetDCw(null);
    let png = null;
    try {
      const bmi = Buffer.alloc(64); // BITMAPINFOHEADER + 余量
      bmi.writeUInt32LE(40, 0);
      GetDIBits(hdc, ii.hbmColor, 0, 0, null, bmi, 0); // bits=null：回填真实宽高/位深
      const w = bmi.readInt32LE(4), h = Math.abs(bmi.readInt32LE(8));
      if (w > 0 && h > 0 && w * h <= 4096 * 4096) {
        bmi.writeUInt32LE(40, 0);
        bmi.writeInt32LE(-h, 8);   // 负高度 = 自上而下，免行翻转
        bmi.writeUInt16LE(32, 14); // 请求 32bpp 输出
        bmi.writeUInt32LE(0, 16);  // BI_RGB
        const pix = Buffer.alloc(w * h * 4);
        if (GetDIBits(hdc, ii.hbmColor, 0, h, pix, bmi, 0) === h) {
          let alpha = false;
          for (let i = 0; i < pix.length; i += 4) {
            const b = pix[i]; pix[i] = pix[i + 2]; pix[i + 2] = b; // BGRA→RGBA
            if (pix[i + 3] !== 0) alpha = true;
          }
          if (!alpha) for (let i = 3; i < pix.length; i += 4) pix[i] = 255; // 无 alpha 通道按不透明处理
          png = pngEncode(w, h, pix);
        }
      }
    } finally {
      ReleaseDCw(null, hdc);
      try { DeleteObject(ii.hbmColor); } catch { /* 已失效 */ }
      if (ii.hbmMask) { try { DeleteObject(ii.hbmMask); } catch { /* 已失效 */ } }
    }
    return png;
  } finally { DestroyIcon(hicon); }
}

// 资源文件第 index 帧（负数=资源 ID）→ PNG；256/48/32 逐级降级
function iconPngFor(file, index = 0) {
  for (const size of [256, 48, 32]) {
    const phBuf = Buffer.alloc(8), pidBuf = Buffer.alloc(4);
    const hicon = PrivateExtractIconsW(file, index, size, size, phBuf, pidBuf, 1, 0) > 0 ? koffi.decode(phBuf, 0, 'void *') : null;
    if (!hicon || !Number(hicon)) continue;
    const png = hiconToPng(hicon);
    if (png) return png;
  }
  return null;
}

// shell 图标解析兑底：SHGetFileInfoW 能解 .lnk/.url 的关联图标（.chm 帮助、IDList-only、
// imageres 引用等 PrivateExtractIconsW 直抽不到的），先把 shell 实际显示的图标资源定位出来再按帧抽
const SHGFI_ICON = 0x100, SHGFI_SMALLICON = 0x1, SHGFI_ICONLOCATION = 0x1000;
const wstrOf = (chars) => { let s = ''; for (const c of chars) { if (!c) break; s += String.fromCharCode(c); } return s; };
const readW = (buf) => { let s = ''; for (let i = 0; i + 1 < buf.length; i += 2) { const c = buf.readUInt16LE(i); if (!c) break; s += String.fromCharCode(c); } return s; };
// 文档扩展名 → 关联图标（HKCR\.ext 默认类 → DefaultIcon，形如 "路径,索引"）
const DOC_EXTS = ['.pdf', '.chm', '.html', '.htm', '.txt', '.mht', '.rtf', '.msi'];
function docIconLocation(ext) {
  try {
    const cls = Buffer.alloc(520);
    const n1 = Buffer.alloc(4); n1.writeUInt32LE(520);
    if (RegGetValueW(0x80000000, ext, '', 6, null, cls, n1) !== 0) return null;
    const klass = readW(cls);
    if (!klass) return null;
    const val = Buffer.alloc(2084);
    const n2 = Buffer.alloc(4); n2.writeUInt32LE(2084);
    if (RegGetValueW(0x80000000, klass + '\\DefaultIcon', '', 6, null, val, n2) !== 0) return null;
    return readW(val) || null;
  } catch { return null; }
}
// 展开 %env%；进程环境缺常见 shell 目录变量（如 ProgramFiles(x86)）时用 SHGetFolderPathW 兜底；
// 仍解不开返回 null（该候选不可用）
function expandIconPath(p) {
  if (!p.includes('%')) return p;
  try {
    const out = Buffer.alloc(2084);
    if (ExpandEnvironmentStringsW(p, out, 1042) > 0) { const s = readW(out); if (s) p = s; }
    if (p.includes('%')) {
      const folders = { '%programfiles(x86)%': 42, '%programfiles%': 38, '%systemroot%': 36, '%windir%': 36, '%system%': 37 };
      for (const [name, csidl] of Object.entries(folders)) {
        if (!p.toLowerCase().includes(name)) continue;
        const buf = Buffer.alloc(520);
        if (SHGetFolderPathW(null, csidl, null, 0, buf) === 0) {
          const dir = readW(buf);
          if (dir) p = p.replace(new RegExp(name.replace(/[()]/g, '\\$&'), 'gi'), dir);
        }
      }
    }
    if (p.includes('%')) return null;
    return p;
  } catch { return null; }
}
function shellIconLocation(p) { // → { path, index } | null
  try {
    const sfi = Buffer.alloc(koffi.sizeof('SHFILEINFOW'));
    if (!SHGetFileInfoW(p, 0, sfi, sfi.length, SHGFI_ICONLOCATION)) return null;
    const o = koffi.decode(sfi, 'SHFILEINFOW');
    let p2 = wstrOf(o.szDisplayName);
    if (!p2) return null;
    if (p2.includes('%')) { // IconLocation 可能带未展开的环境变量
      const out = Buffer.alloc(2084);
      if (ExpandEnvironmentStringsW(p2, out, 1042) > 0) { const s = readW(out); if (s) p2 = s; }
    }
    return { path: p2, index: o.iIcon };
  } catch { return null; }
}
function shellIconPng(p, small) { // shell 直取系统尺寸图标（32/16px），最后兑底
  try {
    const sfi = Buffer.alloc(koffi.sizeof('SHFILEINFOW'));
    if (!SHGetFileInfoW(p, 0, sfi, sfi.length, SHGFI_ICON | (small ? SHGFI_SMALLICON : 0))) return null;
    const o = koffi.decode(sfi, 'SHFILEINFOW');
    if (!Number(o.hIcon)) return null;
    return hiconToPng(o.hIcon); // 内部会销毁 shell 返回的 HICON
  } catch { return null; }
}

async function extractIcons(apps) {
  const crypto = require('crypto');
  // 提取算法版本：改图标链路（lnkInfo/关联解析/尺寸策略等）时 +1，目录与 hash 同时变化，旧缓存整体失效
  const ICON_CACHE_VER = 3;
  const outDir = path.join(app.getPath('userData'), `icon-cache-v${ICON_CACHE_VER}`);
  fs.mkdirSync(outDir, { recursive: true });
  const idOf = (p) => crypto.createHash('md5').update(`${ICON_CACHE_VER}|${p}`).digest('hex').slice(0, 12);
  iconCache = { dir: outDir, idOf, allowed: new Set(apps.map((a) => a.path.toLowerCase())) };
  const iconUrl = (p) => `${ICON_SCHEME}://icon/?p=${encodeURIComponent(p)}`;
  const missFile = path.join(outDir, 'missing.json');
  const readMissing = () => {
    try { return new Set(JSON.parse(fs.readFileSync(missFile, 'utf8'))); } catch { return new Set(); }
  };
  // 已确认无法提取图标的快捷方式记入 missing.json，避免每次启动都重跑提取
  const readCachedIcons = async () => {
    const missing = readMissing();
    const fresh = [];
    for (const a of apps) {
      const f = path.join(outDir, idOf(a.path) + '.png');
      if (!fs.existsSync(f)) { if (!missing.has(a.path)) return null; continue; } // 新应用 → 走增量提取
      fresh.push([a.path, f]);
    }
    const icons = {};
    await Promise.all(fresh.map(async ([p2, f]) => { icons[p2] = iconUrl(p2); }));
    return icons;
  };
  const finishIcons = (icons, tag) => {
    iconMap = icons;
    if (iconReadyResolve) { iconReadyResolve(); iconReadyResolve = null; }
    let dim = 'n/a';
    if (iconCache) { try { const sf0 = apps.map((a) => path.join(iconCache.dir, iconCache.idOf(a.path) + '.png')).find(fs.existsSync); if (sf0) { const b = fs.readFileSync(sf0); dim = `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; } } catch { /* 取样失败不致命 */ } }
    console.log(`[icons] ${tag} ${Object.keys(icons).length} @ ${dim}`);
    // 缓存命中是同步完成的，可能早于页面注册监听：等页面加载完再发，否则广播会被丢弃
    const sendIcons = () => { if (win && !win.isDestroyed()) win.webContents.send('icons-ready', icons); };
    if (win && !win.isDestroyed() && win.webContents.isLoading()) win.webContents.once('did-finish-load', sendIcons);
    else sendIcons();
    const sm = getSmoke(); if (sm) sm.onIconsReady();
  };
  // 缓存命中：直接回传；增量部分用 koffi 在主进程内提取（无子进程）
  const cached = await readCachedIcons();
  if (cached) return finishIcons(cached, 'cache hit');
  const missing = readMissing();
  const icons = {};
  for (const a of apps) {
    const f = path.join(outDir, idOf(a.path) + '.png');
    if (fs.existsSync(f)) { icons[a.path] = iconUrl(a.path); continue; }
    if (missing.has(a.path)) continue;
    const isLnk = /\.lnk$/i.test(a.path);
    const info = isLnk ? lnkInfo(a.path) : null;
    let effTarget = info && info.target;
    if (!effTarget && info && info.pidl && info.pidl.length > 6) { // IDList-only 快捷方式：SHGetPathFromIDListW 解 PIDL
      const out = Buffer.alloc(2084);
      if (SHGetPathFromIDListW(info.pidl, out)) { const s = readW(out); if (s) effTarget = s; }
    }
    let png = null;
    if (info && info.iconPath) { // ① 内嵌 IconLocation：声明式纯净图标，无快捷方式箭头
      const ipx = expandIconPath(info.iconPath);
      if (ipx) {
        let ip = ipx;
        if (!fs.existsSync(ip) && effTarget && !path.isAbsolute(ip)) ip = path.join(path.dirname(effTarget), ip); // 相对路径按目标目录解析
        if (fs.existsSync(ip)) png = iconPngFor(ip, info.iconIndex);
      }
    }
    if (!png && effTarget && fs.existsSync(effTarget)) png = iconPngFor(effTarget); // ② 快捷方式目标
    if (!png && !isLnk) png = iconPngFor(a.path); // 非快捷方式的资源文件本身
    if (!png) { // ④ 关联图标：文档类目标（.pdf/.chm/.html/.txt）走注册表 DefaultIcon，再退 shell ICONLOCATION
      const cands = [];
      const ext = effTarget ? path.extname(effTarget).toLowerCase() : '';
      if (effTarget && fs.existsSync(effTarget) && DOC_EXTS.includes(ext)) {
        const di = docIconLocation(ext);
        if (di) cands.push(di);
      }
      if (effTarget && fs.existsSync(effTarget)) { const l = shellIconLocation(effTarget); if (l && l.path) cands.push(l.path + (l.index ? ',' + l.index : '')); }
      { const l = shellIconLocation(a.path); if (l && l.path) cands.push(l.path + (l.index ? ',' + l.index : '')); }
      for (const cand of cands) {
        let ip = cand, idx = 0;
        const ci = ip.lastIndexOf(',');
        if (ci > 0) { const nn = parseInt(ip.slice(ci + 1), 10); if (Number.isFinite(nn)) { idx = nn; ip = ip.slice(0, ci); } }
        ip = ip.replace(/^"|"$/g, '');
        ip = expandIconPath(ip);
        if (!ip) continue;
        if (!fs.existsSync(ip) && !path.isAbsolute(ip)) ip = path.join('C:\\Windows\\System32', ip);
        if (fs.existsSync(ip)) { png = iconPngFor(ip, idx); if (png) break; }
      }
    }
    if (!png && effTarget && fs.existsSync(effTarget)) png = shellIconPng(effTarget, false) || shellIconPng(effTarget, true); // ⑤ 目标文件的 shell 图标（exe/dll 直取不加箭头）
    if (!png) png = shellIconPng(a.path, false) || shellIconPng(a.path, true); // ⑥ 最后兑底：shell 直取（此路会烤入快捷方式小箭头）
    if (png) { fs.writeFileSync(f, png); icons[a.path] = iconUrl(a.path); }
    else missing.add(a.path);
    await new Promise((r) => setImmediate(r)); // 逐个让出事件循环，避免主进程长时间阻塞
  }
  try { fs.writeFileSync(missFile, JSON.stringify([...missing])); } catch { /* 仅缓存用途 */ }
  finishIcons(icons, 'extracted');
}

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
      recordRecent(appPath, name);
      return shell.openExternal(appPath);
    }
  }
  // 文件路径：必须命中开始菜单扫描结果，不再把任意路径交给 shell.openPath
  const hit = scanApps().some(a => a.path.toLowerCase() === appPath.toLowerCase());
  if (!hit) {
    console.warn('[ipc] blocked path not in app scan: ' + appPath.slice(0, 120));
    return false;
  }
  recordRecent(appPath, name);
  return shell.openPath(appPath);
});

safeHandle('open-pictures', () => { require('child_process').exec('explorer.exe shell:My Pictures'); });
safeHandle('open-videos', () => { require('child_process').exec('explorer.exe shell:My Video'); });
safeHandle('open-music', () => { require('child_process').exec('explorer.exe shell:My Music'); });
safeHandle('get-device-info', () => ({ hostname: require('os').hostname(), username: require('os').userInfo().username }));

// 实时网络状态：走常驻 sysinfo 通道的 net 命令（Get-NetConnectionProfile 免权限），
// 不再每 30 秒 spawn 一次 PowerShell；30s 内复用结果 + 合并并发请求
let netCache = null, netCacheTs = 0, netPending = null;
function networkInfo() {
  if (netCache && Date.now() - netCacheTs < 30000) return Promise.resolve(netCache);
  if (netPending) return netPending;
  netPending = (async () => {
    let r = { connected: false, unknown: true };
    const raw = await sys.request('net', 12000);
    if (raw) {
      try {
        const info = JSON.parse(raw);
        if (info && typeof info.connected === 'boolean') {
          r = { connected: info.connected, ssid: info.ssid || null, signal: null };
        }
      } catch { /* 解析失败时保留 unknown */ }
    }
    // 瞬时失败不覆盖最后一次有效连接
    if (r.unknown && netCache?.connected) r = { ...netCache, stale: true };
    netCache = r; netCacheTs = Date.now(); netPending = null;
    return r;
  })();
  return netPending;
}
safeHandle('get-network-info', networkInfo);

// ---------- 控制中心：快捷状态 / 音量 / 亮度 ----------
// 一个常驻 PowerShell 通道（scripts/sysinfo.ps1）替代历次 spawn：
// 冷启动一次（含 Add-Type 编译 COM 声明），此后每条查询/设置只需 stdin 写一行，毫秒级返回；
// 音量/亮度本质是 COM/WMI，koffi 无法调 vtable，这是不引入子进程风暴的最稳替代。
const { spawn } = require('child_process');
const sys = (() => {
  let proc = null, buf = '', queue = [];
  const start = () => {
    proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'scripts', 'sysinfo.ps1').replace('app.asar', 'app.asar.unpacked')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        const job = queue.shift();
        if (job) { clearTimeout(job.timer); job.resolve(line); }
        const next = queue[0];
        if (next) next.arm(); // 下一条等到真正轮到它才开始计时
      }
    });
    proc.stderr.resume(); // 防止警告堆积撑爆管道
    const drop = () => {
      const q = queue; queue = []; buf = ''; proc = null;
      q.forEach((j) => { clearTimeout(j.timer); j.resolve(null); });
    };
    proc.on('exit', drop);
    proc.on('error', drop);
    return proc;
  };
  return {
    request(cmd, timeout = 8000) {
      return new Promise((resolve) => {
        const p = proc || start();
        const job = { resolve, timer: null };
        // 超时只在轮到队首时才开始计时：排队等待不消耗 timeout，
        // 否则慢查询（net/bt 各 ~6-8s）会把后面 vol/bri 的 8s 定时器耗光并误杀整个进程
        job.arm = () => {
          if (job.timer) return;
          job.timer = setTimeout(() => {
            const i = queue.indexOf(job);
            if (i >= 0) queue.splice(i, 1);
            try { p.kill(); } catch { /* 已退出 */ }
            resolve(null); // 超时杀掉进程，下次请求自动重启，避免流错位
          }, timeout);
        };
        queue.push(job);
        if (queue.length === 1) job.arm(); // 只有队首开始计时
        try { p.stdin.write(cmd + '\n'); } catch {
          const i = queue.indexOf(job);
          if (i >= 0) queue.splice(i, 1);
          clearTimeout(job.timer);
          resolve(null);
          const next = queue[0];
          if (next) next.arm();
        }
      });
    },
    kill() { try { proc && proc.kill(); } catch { /* 已退出 */ } },
  };
})();

// ---------- 音乐卡：Windows SMTC 媒体会话（scripts/smtc.ps1 常驻通道） ----------
// 与 sysinfo 通道分开：net/bt 查询可能排队数秒，不能拖慢播放/暂停/切歌按钮的响应。
// 子进程按 500ms 轮询会话；元数据变化才输出整行状态（含封面），进度单独走轻量 progress 行（≤1Hz）。
// SMOKE_MEDIA：用可控假数据验证播放态 UI、进度增量更新与命令链路，不启动真实子进程。
const MEDIA_MOCK = (process.env.SMOKE_TEST && process.env.SMOKE_MEDIA) ? (() => {
  const px = Buffer.alloc(24 * 24 * 4);
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
    const o = (y * 24 + x) * 4;
    px[o] = 90 + x * 6; px[o + 1] = 70 + y * 4; px[o + 2] = 190; px[o + 3] = 255;
  }
  const thumb = 'data:image/png;base64,' + pngEncode(24, 24, px).toString('base64');
  const noThumb = !!process.env.SMOKE_MEDIA_NO_THUMB; // 模拟无封面、无歌手的通用播放器（如浏览器视频）
  if (process.env.SMOKE_MEDIA_LONG_TITLE) return {
    has: true, status: 'playing',
    title: '这是一首名字特别特别长的测试歌曲用来验证单行省略效果',
    artist: '一位名字同样很长的测试歌手', album: '超长专辑名称测试',
    app: 'MockPlayer', canNext: true, canPrev: true, canPlayPause: true,
    pos: 65000, dur: 245000, thumb,
  };
  return noThumb ? {
    has: true, status: 'playing', title: '示例视频标题', artist: '', album: '',
    app: 'chrome.exe', canNext: true, canPrev: true, canPlayPause: true,
    pos: 18000, dur: 245000, thumb: '',
  } : {
    has: true, status: 'playing', title: '测试歌曲·起风了', artist: '测试歌手', album: '测试专辑',
    app: 'MockPlayer', canNext: true, canPrev: true, canPlayPause: true,
    pos: 42000, dur: 213000, thumb,
  };
})() : null;
let mediaMockIgnoreOnce = false;
let mediaMockTimer = null;
const mediaState = { has: false };
let mediaProgress = { pos: 0, dur: 0 };
const mediaSend = (channel, payload) => {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isLoading()) win.webContents.send(channel, payload);
};
const mediaCombined = () => ({ ...mediaState, pos: Number(mediaProgress.pos) || 0, dur: Number(mediaProgress.dur) || 0 });
const startMediaMock = () => {
  if (!MEDIA_MOCK || mediaMockTimer) return;
  // 模拟真实播放器：进度每秒推进 1s，只发轻量 progress 消息（不含封面）
  mediaMockTimer = setInterval(() => {
    if (!MEDIA_MOCK.has || MEDIA_MOCK.status !== 'playing') return;
    const dur = Math.max(0, Number(MEDIA_MOCK.dur) || 0);
    const pos = Math.max(0, Number(MEDIA_MOCK.pos) || 0);
    if (dur <= 0 || pos >= dur) return;
    MEDIA_MOCK.pos = Math.min(dur, pos + 1000);
    mediaSend('media-progress', { pos: MEDIA_MOCK.pos, dur });
  }, 1000);
};
const smtc = (() => {
  let proc = null, buf = '', stopped = false, restartTimer = null, apiUnsupported = false;
  const sendState = (s) => mediaSend('media-state', s);
  const sendProgress = (p) => mediaSend('media-progress', p);
  const reset = () => {
    const had = mediaState.has || mediaProgress.pos || mediaProgress.dur;
    Object.keys(mediaState).forEach((k) => delete mediaState[k]);
    mediaState.has = false;
    mediaProgress = { pos: 0, dur: 0 };
    if (had) sendState({ has: false, pos: 0, dur: 0 });
  };
  const start = () => {
    if (proc || stopped || apiUnsupported) return;
    let p;
    try {
      p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'scripts', 'smtc.ps1').replace('app.asar', 'app.asar.unpacked')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) { console.error('[smtc] spawn failed:', e.message); return; }
    proc = p;
    if (process.env.SMOKE_TEST) console.log('[smtc] spawned pid=' + p.pid);
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      if (proc !== p) return;
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line || line[0] !== '{') continue;
        let s;
        try { s = JSON.parse(line); } catch { continue; }
        // 进度消息：只更新 pos/dur，绝不携带/重发封面
        if (s && s.type === 'progress') {
          mediaProgress = { pos: Math.max(0, Number(s.pos) || 0), dur: Math.max(0, Number(s.dur) || 0) };
          sendProgress(mediaProgress);
          continue;
        }
        if (s && s.unsupported) { // Windows 10 <1809 等无 SMTC API：不再重启工作进程，卡片保持启动器态
          apiUnsupported = true;
          console.log('[smtc] Windows SMTC API unavailable; music card stays in launcher state');
        }
        const meta = (s && typeof s === 'object') ? { ...s } : { has: false };
        delete meta.type;
        let pos = Math.max(0, Number(meta.pos) || 0);
        const dur = Math.max(0, Number(meta.dur) || 0);
        delete meta.pos; delete meta.dur;
        // 部分播放器（如 Edge 文件/网页音频）暂停时仍回传上次快照的 Position：
        // 同一曲目由 playing → paused 且仅回退几秒内，保留最后已知进度，避免暂停瞬间进度条倒退。
        const sameTrack = meta.has && mediaState.has
          && meta.title === mediaState.title && meta.artist === mediaState.artist
          && meta.album === mediaState.album && meta.app === mediaState.app;
        if (meta.status === 'paused' && mediaState.status === 'playing' && sameTrack && dur > 0
            && pos < mediaProgress.pos && mediaProgress.pos - pos <= 3000) {
          pos = Math.min(mediaProgress.pos, dur);
        }
        Object.keys(mediaState).forEach((k) => delete mediaState[k]);
        Object.assign(mediaState, meta);
        mediaProgress = { pos: dur > 0 ? Math.min(pos, dur) : pos, dur };
        if (process.env.SMOKE_TEST) console.log('[smtc] state', mediaState.has, mediaState.status || '-', mediaState.title || '-');
        sendState(mediaCombined());
      }
    });
    let errTail = '';
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', (d) => { errTail = (errTail + d).slice(-500); });
    p.stdin.on('error', () => {});
    let exited = false;
    const drop = () => {
      if (proc !== p) return;
      if (!exited) { exited = true; if (errTail.trim() && !stopped) console.error('[smtc] worker stderr:', errTail.trim()); }
      proc = null; buf = '';
      reset();
      if (!stopped && !apiUnsupported) restartTimer = setTimeout(start, 4000); // 子进程异常退出：延迟重启
    };
    p.on('exit', drop);
    p.on('error', (e) => { errTail += ' spawn-error: ' + e.message; drop(); });
  };
  return {
    start() { if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; } start(); },
    state() { return mediaCombined(); },
    command(cmd) {
      if (!proc || !['toggle', 'play', 'pause', 'next', 'prev'].includes(cmd)) return false;
      try { proc.stdin.write(cmd + '\n'); return true; } catch { return false; }
    },
    kill() {
      stopped = true;
      if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
      try { if (proc) { proc.stdin.write('quit\n'); proc.kill(); } } catch { /* 已退出 */ }
    },
  };
})();
safeHandle('get-media-state', () => MEDIA_MOCK || smtc.state());
safeHandle('media-command', (_e, cmd) => {
  if (!MEDIA_MOCK) return smtc.command(cmd);
  if (cmd === 'toggle' && process.env.SMOKE_MEDIA_IGNORE_ONCE && !mediaMockIgnoreOnce) {
    mediaMockIgnoreOnce = true; // 模拟忽略命令、不刷新状态的播放器：验证乐观更新会被回执校验纠正
    return true;
  }
  if (cmd === 'toggle') MEDIA_MOCK.status = MEDIA_MOCK.status === 'playing' ? 'paused' : 'playing';
  else if (cmd === 'play') MEDIA_MOCK.status = 'playing';
  else if (cmd === 'pause') MEDIA_MOCK.status = 'paused';
  else if (cmd === 'next') {
    MEDIA_MOCK.title = '第二首测试曲'; MEDIA_MOCK.artist = '另一个歌手'; MEDIA_MOCK.album = '测试专辑';
    MEDIA_MOCK.status = 'playing'; MEDIA_MOCK.pos = 5000; MEDIA_MOCK.dur = 198000;
  } else if (cmd === 'prev') {
    MEDIA_MOCK.title = '测试歌曲·起风了'; MEDIA_MOCK.artist = '测试歌手'; MEDIA_MOCK.album = '测试专辑';
    MEDIA_MOCK.status = 'playing'; MEDIA_MOCK.pos = 12000; MEDIA_MOCK.dur = 213000;
  } else return false;
  mediaSend('media-state', { ...MEDIA_MOCK });
  return true;
});

let quickCache = null, quickCacheTs = 0, quickPending = null;
function computeQuick() {
  if (quickPending) return quickPending; // 并发请求合并：一次刷新只跑一轮查询
  quickPending = (async () => {
    const [net, bt, vol, bri] = await Promise.all([
      networkInfo(),
      sys.request('bt', 15000),
      sys.request('vol'),
      sys.request('bri'),
    ]);
    quickCache = {
      net,
      bt: bt != null && +bt > 0,
      // 注意 \d：PowerShell 输出的是数字，之前写成 /^d+$/ 永远匹配失败
      volume: vol != null && /^\d+$/.test(vol) ? +vol : null,
      brightness: bri != null && /^\d+$/.test(bri) ? +bri : null,
    };
    quickCacheTs = Date.now();
    quickPending = null;
    // 结果主动推给渲染层，取代渲染层每 30s 轮询 getQuickState()（避免两路轮询叠加触发额外查询）
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isLoading()) {
      win.webContents.send('quick-state', quickCache);
    }
    return quickCache;
  })().catch((e) => { quickPending = null; console.error('[quick]', e); return quickCache; });
  return quickPending;
}
safeHandle('get-quick-state', () => {
  // 首次启动尚未采集时返回占位值，不在这里触发采集（首次采集已延后，见 whenReady）；
  // 有过缓存且已过期时才顺带刷新（面板打开时拿到的就是新值）
  if (!quickCache) return { net: { connected: false, unknown: true }, bt: false, volume: null, brightness: null };
  return (Date.now() - quickCacheTs < 15000) ? quickCache : computeQuick();
});
safeHandle('set-volume', (_e, v) => {
  const val = clampInt(v, 0, 100);
  if (val === null) return false; // 非数值：拒绝，避免 NaN|0 落到 0 把音量打成静音
  if (quickCache) quickCache.volume = val; // 立即回写，避免面板轮询拿旧值把滑杆弹回去
  return sys.request('vol! ' + val, 4000);
});
safeHandle('set-brightness', (_e, v) => {
  const val = clampInt(v, 0, 100);
  if (val === null) return false;
  if (quickCache) quickCache.brightness = val;
  return sys.request('bri! ' + val, 4000);
});

// ---------- 通知中心：事件流持久化 ----------
safeHandle('push-notification', (_e, n) => {
  if (!n || typeof n !== 'object') return;
  const type = isStr(n.type) && NOTIF_TYPES.has(n.type) ? n.type : 'info';
  const text = stripCtrl(isStr(n.text) ? n.text : '').slice(0, MAX_TEXT_LEN);
  if (!text) return;
  const list = config.notifications || [];
  list.unshift({ id: Date.now() + Math.random(), ts: Date.now(), type, text });
  config.notifications = list.slice(0, 50);
  saveConfig(config);
  win && win.webContents.send('notifications-changed');
});
safeHandle('get-notifications', () => ({ list: config.notifications || [], readTs: config.notifRead || 0 }));
safeHandle('clear-notifications', () => {
  config.notifications = [];
  saveConfig(config);
  win && win.webContents.send('notifications-changed');
});
safeHandle('mark-notifications-read', () => {
  config.notifRead = Date.now();
  saveConfig(config);
  win && win.webContents.send('notifications-changed');
});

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
    if (process.env.SMOKE_TEST) config.glass = false; // 自检强制清透态
    // 壁纸协议：流式响应 + ACAO（渲染层 <img/video crossorigin=anonymous> 画布取样需要）
    protocol.handle(WALLPAPER_SCHEME, async (req) => {
      try {
        const p = new URL(req.url).searchParams.get('p') || '';
        // 只暴露当前配置的壁纸文件，不开放任意路径读取
        if (!p || path.normalize(p).toLowerCase() !== path.normalize(config.wallpaper || '').toLowerCase()) {
          return new Response('forbidden', { status: 403 });
        }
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
        if (!iconCache || !iconCache.allowed.has(p.toLowerCase())) return new Response('forbidden', { status: 403 });
        const f = path.join(iconCache.dir, iconCache.idOf(p) + '.png');
        if (!fs.existsSync(f)) return new Response('not found', { status: 404 });
        const resp = await net.fetch(pathToFileURL(f).toString());
        return new Response(resp.body, { status: resp.status, headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable' } });
      } catch { return new Response('error', { status: 500 }); }
    });
    // 隐藏任务栏必须先于建窗：窗口按工作区尺寸创建，任务栏还在时会被钳到工作区高度，
    // 底部就铺不满；先隐藏再建窗，画布才是完整的 1920×1080
    if (fullscreenOn()) setTaskbarHidden(true);
    createWindow();
    createTray();
    applyFullscreen(); // 跟随配置：全屏模式铺满整屏并隐藏任务栏
    extractIcons(scanApps()).catch((e) => {
      console.error('[icons] extract crashed:', e);
      if (iconReadyResolve) { iconReadyResolve(); iconReadyResolve = null; } // 别让等待图标的渲染层挂住
    });
    // 首次采集延后：避免登录瞬间窗口绘制、图标缓存与 PowerShell 启动/Add-Type 编译同时抢 CPU
    setTimeout(() => computeQuick(), 4000);
    if (MEDIA_MOCK) startMediaMock(); // 音乐卡假数据：每秒推进进度（仅轻量 progress）
    else if (!process.env.SMOKE_NO_MEDIA) setTimeout(() => smtc.start(), 5000); // 音乐卡 SMTC 媒体会话：再晚 1s，错开冷启动
    // 最小化到任务栏时没人看面板：跳过周期采集，避免后台白跑 PowerShell/netsh
    // 状态面板只在看得见时才有意义：聚焦 30s 一轮，失焦/最小化降为 3min 一轮；聚焦瞬间立即刷新
    const POLL_ACTIVE = 30000, POLL_IDLE = 3 * 60 * 1000;
    let pollTimer = setInterval(pollTick, POLL_IDLE);
    function pollTick() {
      if (!win || win.isDestroyed()) return;
      const visible = !win.isMinimized() && win.isFocused();
      computeQuick();
      clearInterval(pollTimer);
      pollTimer = setInterval(pollTick, visible ? POLL_ACTIVE : POLL_IDLE);
    }
    win.on('focus', () => { clearInterval(pollTimer); pollTimer = setInterval(pollTick, POLL_ACTIVE); });
    win.on('show', () => { if (quickCache) computeQuick(); }); // 启动时的首次 show 不触发；之后从最小化恢复才刷新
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
    const sm = getSmoke(); if (sm) sm.startSmoke({ app, win, config, saveConfig, smtc, MEDIA_MOCK, appRoot: __dirname, screen, BrowserWindow, shell });
  });
  app.on('window-all-closed', () => { /* 常驻托盘 */ });
  app.on('before-quit', () => {
    if (mediaMockTimer) { clearInterval(mediaMockTimer); mediaMockTimer = null; }
    sys.kill();
    smtc.kill();
    if (fullscreenOn()) setTaskbarHidden(false); // 退出必须把任务栏还回去
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; writeConfigNow(); }
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
}
