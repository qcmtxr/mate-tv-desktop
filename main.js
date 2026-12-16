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

// ---------- 窗口 ----------
let win = null;
let tray = null;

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
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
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
ipcMain.handle('get-display-info', displayInfo);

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
function setSetting(key, val) {
  if (key === 'autostart') app.setLoginItemSettings({ openAtLogin: !!val });
  else if (key === 'fullscreen') { config.fullscreen = !!val; delete config.hideTaskbar; saveConfig(config); applyFullscreen(); }
  else if (['glass', 'glow', 'defaultScene', 'aiAgent', 'removedCards', 'lastPage', 'dockApps', 'folderApps', 'videoApps', 'musicApps'].includes(key)) { config[key] = val; saveConfig(config); }
  // 切页是高频操作：只落盘，不广播 settings-changed、也不重建托盘菜单
  if (key === 'lastPage') return currentSettings();
  const s = currentSettings();
  win && win.webContents.send('settings-changed', s);
  refreshTrayMenu();
  return s;
}
ipcMain.handle('get-settings', currentSettings);
ipcMain.handle('set-setting', (_e, key, val) => setSetting(key, val));
ipcMain.handle('clear-wallpaper', () => {
  delete config.wallpaper;
  saveConfig(config);
  win && win.webContents.send('wallpaper-changed', null);
});
ipcMain.handle('show-original-desktop', () => { if (win) win.minimize(); });

// ---------- 拓展页持久化 / 剪贴板 ----------
ipcMain.handle('set-pages', (_e, pages) => {
  config.pages = Array.isArray(pages) ? pages : [];
  saveConfig(config);
});
ipcMain.handle('copy-text', (_e, t) => {
  require('electron').clipboard.writeText(String(t || ''));
});
// 输入框右键编辑菜单（剪切 / 复制 / 粘贴 / 全选）：走 webContents 原生编辑命令，焦点元素由渲染层先还原
ipcMain.handle('edit-action', (e, action) => {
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
ipcMain.handle('get-config', () => config);
ipcMain.handle('pick-wallpaper', pickWallpaper);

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
ipcMain.handle('get-apps', () => scanApps());
// 图标提取可能几秒才完成：get-icons 等到提取结束再返回，渲染层因此不必依赖一次性的 icons-ready 广播
ipcMain.handle('get-icons', async () => { await iconReady; return iconMap; });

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

// 冒烟截图落盘目录：源码运行写仓库根（便于文档引用）；打包(asar)运行 __dirname 只读，改写 userData
const smokeShotPath = (name) => path.join(__dirname.includes('app.asar') ? app.getPath('userData') : __dirname, name);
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
    // 图标回归自检：等全量高清图标送达并重绘后截一张首页，便于肉眼核对清晰度
    if (process.env.SMOKE_ICONS) setTimeout(async () => {
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(smokeShotPath('preview-icons.png'), img.toPNG());
      } catch (e) { console.error('[smoke] icon capture failed', e); }
      console.log('[smoke] icons done');
      app.quit();
    }, 1500);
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

ipcMain.handle('launch-app', async (_e, appPath, name) => {
  if (name) {
    const recent = (config.recent || []).filter(r => r.path !== appPath);
    recent.unshift({ path: appPath, name });
    config.recent = recent.slice(0, 4);
    saveConfig(config);
  }
  if (/^[a-z][a-z0-9+.-]+:/i.test(appPath)) return shell.openExternal(appPath);
  return shell.openPath(appPath);
});

ipcMain.handle('open-pictures', () => { require('child_process').exec('explorer.exe shell:My Pictures'); });
ipcMain.handle('open-videos', () => { require('child_process').exec('explorer.exe shell:My Video'); });
ipcMain.handle('open-music', () => { require('child_process').exec('explorer.exe shell:My Music'); });
ipcMain.handle('get-device-info', () => ({ hostname: require('os').hostname(), username: require('os').userInfo().username }));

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
ipcMain.handle('get-network-info', networkInfo);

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
// 子进程按 700ms 轮询会话，仅在状态变化时输出一行 JSON；命令经 stdin 写入一行。
// SMOKE_MEDIA：用可控假数据验证播放态 UI 与命令链路，不启动真实子进程
const MEDIA_MOCK = (process.env.SMOKE_TEST && process.env.SMOKE_MEDIA) ? (() => {
  const px = Buffer.alloc(24 * 24 * 4);
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
    const o = (y * 24 + x) * 4;
    px[o] = 90 + x * 6; px[o + 1] = 70 + y * 4; px[o + 2] = 190; px[o + 3] = 255;
  }
  const noThumb = !!process.env.SMOKE_MEDIA_NO_THUMB; // 模拟无封面、无歌手的通用播放器（如浏览器视频）
  return noThumb ? {
    has: true, status: 'playing', title: '示例视频标题', artist: '', album: '',
    app: 'chrome.exe', canNext: true, canPrev: true, canPlayPause: true, thumb: '',
  } : {
    has: true, status: 'playing', title: '测试歌曲·起风了', artist: '测试歌手', album: '测试专辑',
    app: 'MockPlayer', canNext: true, canPrev: true, canPlayPause: true,
    thumb: 'data:image/png;base64,' + pngEncode(24, 24, px).toString('base64'),
  };
})() : null;
let mediaMockIgnoreOnce = false;
const mediaState = { has: false };
const smtc = (() => {
  let proc = null, buf = '', stopped = false, restartTimer = null, apiUnsupported = false;
  const send = (s) => {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isLoading()) win.webContents.send('media-state', s);
  };
  const reset = () => {
    const had = mediaState.has;
    Object.keys(mediaState).forEach((k) => delete mediaState[k]);
    mediaState.has = false;
    if (had) send(mediaState);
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
        if (s && s.unsupported) { // Windows 10 <1809 等无 SMTC API：不再重启工作进程，卡片保持启动器态
          apiUnsupported = true;
          console.log('[smtc] Windows SMTC API unavailable; music card stays in launcher state');
        }
        Object.keys(mediaState).forEach((k) => delete mediaState[k]);
        Object.assign(mediaState, s && typeof s === 'object' ? s : { has: false });
        if (process.env.SMOKE_TEST) console.log('[smtc] state', mediaState.has, mediaState.status || '-', mediaState.title || '-');
        send(mediaState);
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
    state() { return mediaState; },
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
ipcMain.handle('get-media-state', () => MEDIA_MOCK || smtc.state());
ipcMain.handle('media-command', (_e, cmd) => {
  if (!MEDIA_MOCK) return smtc.command(cmd);
  if (cmd === 'toggle' && process.env.SMOKE_MEDIA_IGNORE_ONCE && !mediaMockIgnoreOnce) {
    mediaMockIgnoreOnce = true; // 模拟忽略命令、不刷新状态的播放器：验证乐观更新会被回执校验纠正
    return true;
  }
  if (cmd === 'toggle') MEDIA_MOCK.status = MEDIA_MOCK.status === 'playing' ? 'paused' : 'playing';
  else if (cmd === 'play') MEDIA_MOCK.status = 'playing';
  else if (cmd === 'pause') MEDIA_MOCK.status = 'paused';
  else if (cmd === 'next') { MEDIA_MOCK.title = '第二首测试曲'; MEDIA_MOCK.artist = '另一个歌手'; MEDIA_MOCK.status = 'playing'; }
  else if (cmd === 'prev') { MEDIA_MOCK.title = '测试歌曲·起风了'; MEDIA_MOCK.artist = '测试歌手'; MEDIA_MOCK.status = 'playing'; }
  else return false;
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('media-state', { ...MEDIA_MOCK });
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
ipcMain.handle('get-quick-state', () => {
  // 首次启动尚未采集时返回占位值，不在这里触发采集（首次采集已延后，见 whenReady）；
  // 有过缓存且已过期时才顺带刷新（面板打开时拿到的就是新值）
  if (!quickCache) return { net: { connected: false, unknown: true }, bt: false, volume: null, brightness: null };
  return (Date.now() - quickCacheTs < 15000) ? quickCache : computeQuick();
});
ipcMain.handle('set-volume', (_e, v) => {
  const val = Math.max(0, Math.min(100, v | 0));
  if (quickCache) quickCache.volume = val; // 立即回写，避免面板轮询拿旧值把滑杆弹回去
  return sys.request('vol! ' + val, 4000);
});
ipcMain.handle('set-brightness', (_e, v) => {
  const val = Math.max(0, Math.min(100, v | 0));
  if (quickCache) quickCache.brightness = val;
  return sys.request('bri! ' + val, 4000);
});

// ---------- 通知中心：事件流持久化 ----------
ipcMain.handle('push-notification', (_e, n) => {
  const list = config.notifications || [];
  list.unshift({ id: Date.now() + Math.random(), ts: Date.now(), type: n.type || 'info', text: String(n.text || '') });
  config.notifications = list.slice(0, 50);
  saveConfig(config);
  win && win.webContents.send('notifications-changed');
});
ipcMain.handle('get-notifications', () => ({ list: config.notifications || [], readTs: config.notifRead || 0 }));
ipcMain.handle('clear-notifications', () => {
  config.notifications = [];
  saveConfig(config);
  win && win.webContents.send('notifications-changed');
});
ipcMain.handle('mark-notifications-read', () => {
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
ipcMain.handle('record-usage', (_e, u) => {
  if (isScheme(u.path)) return;
  config.usage = config.usage || {};
  const prev = config.usage[u.path];
  config.usage[u.path] = { name: u.name, count: (prev ? prev.count : 0) + 1, ts: Date.now() };
  saveConfig(config);
  win && win.webContents.send('usage-changed');
});
ipcMain.handle('get-usage', () => Object.entries(config.usage || {})
  .map(([path, u]) => ({ path, ...u }))
  .sort((a, b) => b.ts - a.ts)
  .slice(0, 12));
ipcMain.handle('remove-usage', (_e, path) => {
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
ipcMain.handle('get-wallpaper-data', wallpaperMeta);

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
    if (!MEDIA_MOCK && !process.env.SMOKE_NO_MEDIA) setTimeout(() => smtc.start(), 5000); // 音乐卡 SMTC 媒体会话：再晚 1s，错开冷启动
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
        try { const img = await win.webContents.capturePage(r); fs.writeFileSync(smokeShotPath(name), img.toPNG()); } catch (e) { console.error('[smoke] capture failed', e); }
      };
      const state = async (tag) => console.log(`[smoke] ${tag}`, await js(`(() => {
        const q = (s) => document.querySelector(s);
        const ico = q('#music-art img.music-app-ico');
        return JSON.stringify({
          tag: q('#music-tag').textContent, name: q('#music-name').textContent, sub: q('#music-sub').textContent,
          cover: !!q('#music-art .music-cover'), ico: ico ? Math.round(ico.getBoundingClientRect().width) : 0,
          playMode: q('#music-play').dataset.mode, playTitle: q('#music-play').title,
          prevHidden: q('#music-prev').hidden, nextHidden: q('#music-next').hidden,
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
    } else if (process.env.SMOKE_TEST && process.env.SMOKE_MEDIA) {
      // 音乐卡 SMTC 播放态回归（MEDIA_MOCK 假数据）：封面 / 歌名 / 状态标签 / 暂停 / 下一首
      const js = (c) => win.webContents.executeJavaScript(c);
      const capCard = async (name) => {
        const r = JSON.parse(await js("(() => { const r=document.querySelector('#home-music').getBoundingClientRect(); return JSON.stringify({x:Math.round(r.left-24),y:Math.round(r.top-24),width:Math.round(r.width+48),height:Math.round(r.height+48)}); })()"));
        try { const img = await win.webContents.capturePage(r); fs.writeFileSync(smokeShotPath(name), img.toPNG()); } catch (e) { console.error('[smoke] capture failed', e); }
      };
      const state = async (tag) => console.log(`[smoke] ${tag}`, await js(`(() => {
        const q = (s) => document.querySelector(s);
        const ico = q('#music-art img.music-app-ico');
        return JSON.stringify({
          tag: q('#music-tag').textContent, tagShown: getComputedStyle(q('#music-tag')).display !== 'none',
          name: q('#music-name').textContent, sub: q('#music-sub').textContent,
          ico: ico ? Math.round(ico.getBoundingClientRect().width) : 0,
          icoCover: !!ico && ico.classList.contains('is-cover'),
          icoSrc: ico ? ico.getAttribute('src').slice(0, 22) : '',
          playMode: q('#music-play').dataset.mode, playTitle: q('#music-play').title,
          playDisabled: q('#music-play').disabled,
          prevHidden: q('#music-prev').hidden, nextHidden: q('#music-next').hidden,
          prevBox: (() => { const r = q('#music-prev').getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width)].join(','); })(),
          nextBox: (() => { const r = q('#music-next').getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width)].join(','); })(),
          artTop: getComputedStyle(q('#music-art')).top,
          wallLight: document.body.classList.contains('wall-light'),
          scrim: (() => { const c = getComputedStyle(q('#home-music'), '::after'); return c.content + ' ' + c.height + ' ' + c.backgroundImage.replace(/\s+/g, ' ').slice(0, 100); })(),
          cover: !!q('#music-art .music-cover'),
          aria: q('#home-music').getAttribute('aria-label'),
        });
      })()`));
      setTimeout(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const ignoreOnce = !!process.env.SMOKE_MEDIA_IGNORE_ONCE;
        await state('playing'); await capCard('preview-music-media-playing.png');
        console.log('[smoke] action pause', await js("(() => { document.querySelector('#music-play').click(); return 'clicked'; })()"));
        await wait(350);
        await state('toggle-optimistic'); // 乐观更新：应显示「已暂停」
        if (ignoreOnce) {
          await wait(1600);
          await state('toggle-reconciled'); // 播放器未响应：超时后用主进程真实状态纠正回「播放中」
          console.log('[smoke] media done'); app.quit(); return;
        }
        await capCard('preview-music-media-paused.png');
        console.log('[smoke] action next', await js("(() => { document.querySelector('#music-next').click(); return 'clicked'; })()"));
        await wait(450);
        await state('next'); await capCard('preview-music-media-next.png');
        console.log('[smoke] action toggle', await js("(() => { document.querySelector('#music-play').click(); return 'clicked'; })()"));
        await wait(450);
        await state('toggled');
        console.log('[smoke] media done'); app.quit();
      }, 9000);
    } else if (process.env.SMOKE_TEST && process.env.SMOKE_MUSIC) {
      // 音乐卡回归：长按菜单入口 → 更换音乐应用抽屉（单选）→ 卡片与配置同步（结束后还原配置）
      const before = config.musicApps ?? null;
      const js = (c) => win.webContents.executeJavaScript(c);
      const cap = async (name, rect) => { try { const img = await win.webContents.capturePage(rect || undefined); fs.writeFileSync(smokeShotPath(name), img.toPNG()); } catch (e) { console.error('[smoke] capture failed', e); } };
      const capCard = async (name) => {
        const r = JSON.parse(await js("(() => { const r=document.querySelector('#home-music').getBoundingClientRect(); return JSON.stringify({x:Math.round(r.left-24),y:Math.round(r.top-24),width:Math.round(r.width+48),height:Math.round(r.height+48)}); })()"));
        await cap(name, r);
      };
      const state = async (tag) => console.log(`[smoke] ${tag}`, await js(`(async () => {
        const cfg = await window.desktop.getConfig();
        const ico = document.querySelector('#music-art img.music-app-ico');
        const tagEl = document.querySelector('#music-tag');
        return JSON.stringify({
          tag: tagEl.textContent, tagShown: getComputedStyle(tagEl).display !== 'none',
          tagColor: getComputedStyle(tagEl).color, tagBg: getComputedStyle(tagEl).backgroundColor,
          name: document.querySelector('#music-name').textContent,
          sub: document.querySelector('#music-sub').textContent,
          aria: document.querySelector('#home-music').getAttribute('aria-label'),
          ico: ico ? Math.round(ico.getBoundingClientRect().width) : 0,
          autoRow: !!document.querySelector('#drawer-grid .drawer-auto'),
          autoPicked: !!document.querySelector('#drawer-grid .drawer-auto.is-picked'),
          autoSub: document.querySelector('#drawer-grid .drawer-auto-sub')?.textContent || '',
          toast: document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').textContent,
          menu: [...document.querySelectorAll('#ctx-menu .menu-item')].map(e => e.textContent),
          drawer: !document.querySelector('#drawer').hidden,
          drawerTitle: document.querySelector('#drawer-title').textContent,
          picked: [...document.querySelectorAll('#drawer-grid .drawer-app.is-picked')].map(e => e.dataset.name),
          musicApps: cfg.musicApps || null,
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
    } else if (process.env.SMOKE_TEST && process.env.SMOKE_ICONS) {
      // 只跑图标全量提取 + 截图（由 extractIcons 回调收尾）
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
      setTimeout(async () => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(smokeShotPath('preview-home.png'), img.toPNG()); } catch (e) {} }, 8000);
      setTimeout(() => drag(0.5, 0.2, 0.78), 11000); // 左滑 → 下一页
      setTimeout(() => drag(0.2, 0.5, 0.78), 12000); // 右滑 → 回首页
      setTimeout(() => win.focus(), 13000); // 真实激活路径
      setTimeout(() => click(0.38, 0.63), 14000); // 全部应用卡 → 开抽屉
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
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(smokeShotPath('preview-ext.png'), img.toPNG());
        } catch (e) { console.error(e); }
      }, 25000);
      setTimeout(() => { config.pages = JSON.parse(pagesBefore); saveConfig(config); }, 25500);
      setTimeout(async () => {
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(smokeShotPath('preview.png'), img.toPNG());
          console.log('[smoke] previews saved');
        } catch (e) { console.error('[smoke] capture failed', e); }
        console.log('[smoke] done');
        app.quit();
      }, 26000);
    }
  });
  app.on('window-all-closed', () => { /* 常驻托盘 */ });
  app.on('before-quit', () => {
    sys.kill();
    smtc.kill();
    if (fullscreenOn()) setTaskbarHidden(false); // 退出必须把任务栏还回去
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; writeConfigNow(); }
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
}
