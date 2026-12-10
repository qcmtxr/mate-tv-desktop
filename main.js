// MateTV Desktop - 主进程（单窗口 launcher 架构）
// 一个不透明窗口置于普通窗口 Z 序最底：壁纸自绘、卡片/Dock 直接可点击；
// 所有应用窗口在其之上；Win+D / 托盘可回原桌面。无透明合成、无点击穿透状态机。
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, screen, shell, nativeImage, globalShortcut, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const koffi = require('koffi');

// ---------- Win32 ----------
const user32 = koffi.load('user32.dll');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(void* hwnd, void* after, int x, int y, int cx, int cy, uint32_t flags)');
const HWND_BOTTOM = 1;
const SWP_NOACTIVATE = 0x0010, SWP_SHOWWINDOW = 0x0040, SWP_NOMOVE = 0x0001, SWP_NOSIZE = 0x0002;

// ---------- 配置 ----------
// 开发态与打包态共用同一 userData，壁纸/最近应用/图标缓存不丢
app.setPath('userData', path.join(app.getPath('appData'), 'mate-tv-desktop'));
const configPath = path.join(app.getPath('userData'), 'config.json');
function loadConfig() {
  try { return JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch { return {}; }
}
function saveConfig(cfg) {
  try { fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2)); } catch (e) { console.error(e); }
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

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().size;
  win = new BrowserWindow({
    x: 0, y: 0, width, height,
    frame: false, transparent: false, backgroundColor: '#0b0b16',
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
    sendToBottom();
    win.show();
    console.log('[desktop] launcher at bottom z-order');
  });
  // 离开（焦点给应用窗口）时沉回底层；使用中不抢 Z 序，避免激活-置底消息打架
  win.on('blur', sendToBottom);
  // 兜底：渲染进程若失去响应自动恢复，不再需要任务管理器
  win.on('unresponsive', () => {
    console.log('[desktop] renderer unresponsive, reloading');
    win.webContents.reload();
  });
  win.on('closed', () => { win = null; });
}

function resizeAll() {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  const d = screen.getPrimaryDisplay();
  SetWindowPos(hwndOf(win), null, 0, 0, d.size.width, d.size.height, SWP_NOACTIVATE);
  sendToBottom();
  win.webContents.send('display-changed', displayInfo());
}

function displayInfo() {
  const d = screen.getPrimaryDisplay();
  return { taskbar: d.size.height - d.workAreaSize.height, width: d.size.width, height: d.size.height };
}
ipcMain.handle('get-display-info', displayInfo);

// ---------- 托盘 ----------
function currentSettings() {
  return {
    glass: config.glass === true,
    glow: config.glow !== false,
    defaultScene: config.defaultScene || 'home',
    autostart: app.getLoginItemSettings().openAtLogin,
    wallpaper: config.wallpaper || null,
    aiAgent: config.aiAgent || null,
    pages: config.pages || [],
    removedCards: config.removedCards || [],
    lastPage: config.lastPage || 0,
    dockApps: config.dockApps || null,
    folderApps: config.folderApps || null,
    videoApps: config.videoApps || null,
  };
}
function setSetting(key, val) {
  if (key === 'autostart') app.setLoginItemSettings({ openAtLogin: !!val });
  else if (['glass', 'glow', 'defaultScene', 'aiAgent', 'removedCards', 'lastPage', 'dockApps', 'folderApps', 'videoApps'].includes(key)) { config[key] = val; saveConfig(config); }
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
ipcMain.handle('get-icons', () => iconMap);

// 后台提取真实应用图标（PowerShell + System.Drawing），缓存为 256x256 PNG
// v2：旧缓存是 32px 源拉伸的 64px 图，必须换目录强制重建，否则清晰度不会变
let iconMap = {}; // 供渲染层在错过 icons-ready 广播时主动拉取（如启动极快或窗口重载）
function extractIcons(apps) {
  const crypto = require('crypto');
  const { execFile } = require('child_process');
  const outDir = path.join(app.getPath('userData'), 'icon-cache-v2');
  fs.mkdirSync(outDir, { recursive: true });
  const idOf = (p) => crypto.createHash('md5').update(p).digest('hex').slice(0, 12);
  const missFile = path.join(outDir, 'missing.json');
  const readMissing = () => {
    try { return new Set(JSON.parse(fs.readFileSync(missFile, 'utf8'))); } catch { return new Set(); }
  };
  const readCachedIcons = () => {
    const missing = readMissing();
    const icons = {};
    for (const a of apps) {
      const f = path.join(outDir, idOf(a.path) + '.png');
      if (fs.existsSync(f)) icons[a.path] = 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
      else if (!missing.has(a.path)) return null; // 出现从未提取过的新应用 → 走增量提取
      // 已确认无法提取图标的快捷方式记入 missing.json，避免每次启动都重跑 PowerShell
    }
    return icons;
  };
  const finishIcons = (icons, tag) => {
    iconMap = icons;
    const sample = Object.values(icons)[0];
    const dim = sample ? (() => { const b = Buffer.from(sample.split(',')[1], 'base64'); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; })() : 'n/a';
    console.log(`[icons] ${tag} ${Object.keys(icons).length} @ ${dim}`);
    // 缓存命中是同步完成的，可能早于页面注册监听：等页面加载完再发，否则广播会被丢弃
    const sendIcons = () => { if (win && !win.isDestroyed()) win.webContents.send('icons-ready', icons); };
    if (win && !win.isDestroyed() && win.webContents.isLoading()) win.webContents.once('did-finish-load', sendIcons);
    else sendIcons();
    // 图标回归自检：等全量高清图标送达并重绘后截一张首页，便于肉眼核对清晰度
    if (process.env.SMOKE_ICONS) setTimeout(async () => {
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(__dirname, 'preview-icons.png'), img.toPNG());
      } catch (e) { console.error('[smoke] icon capture failed', e); }
      console.log('[smoke] icons done');
      app.quit();
    }, 1500);
  };
  // 缓存命中：直接回传，省掉每次启动编译 C# + COM 的 PowerShell 进程（约 1-3s）
  const cached = readCachedIcons();
  if (cached) return finishIcons(cached, 'cache hit');
  const listJson = path.join(outDir, 'list.json');
  fs.writeFileSync(listJson, JSON.stringify(apps.map(a => ({ id: idOf(a.path), path: a.path }))));
  execFile('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(__dirname, 'scripts', 'extract-icons.ps1'),
    '-ListJson', listJson, '-OutDir', outDir,
  ], { timeout: 180000, windowsHide: true }, (err, stdout) => {
    if (err) { console.error('[icons] extract failed:', err.message); if (process.env.SMOKE_ICONS) app.quit(); return; }
    let map;
    try { map = JSON.parse(stdout); } catch { console.error('[icons] bad output'); return; }
    const icons = {};
    for (const a of apps) {
      const f = map[idOf(a.path)];
      if (f && fs.existsSync(f)) {
        icons[a.path] = 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
      }
    }
    try { fs.writeFileSync(missFile, JSON.stringify(apps.filter(a => !icons[a.path]).map(a => a.path))); } catch { /* 仅缓存用途 */ }
    finishIcons(icons, 'extracted');
  });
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

// 实时网络状态：netsh 需位置权限，失败回退无线网卡 + Get-NetConnectionProfile（NLA 免权限）
// 状态栏与快捷面板都会周期查询：30s 内复用结果 + 合并并发请求，避免重复起子进程
let netCache = null, netCacheTs = 0, netPending = null, netSkipNetshUntil = 0;
function networkInfo() {
  if (netCache && Date.now() - netCacheTs < 30000) return Promise.resolve(netCache);
  if (netPending) return netPending;
  netPending = new Promise((resolve) => {
    const done = (r) => {
      // 权限或超时造成的瞬时失败，不覆盖最后一次有效连接
      if (r.unknown && netCache?.connected) r = { ...netCache, stale: true };
      netCache = r; netCacheTs = Date.now(); netPending = null; resolve(r);
    };
    const { execFile } = require('child_process');
    const fallback = () => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $a = Get-NetAdapter -Physical -ErrorAction SilentlyContinue |
        Where-Object { $_.InterfaceDescription -match 'Wireless|Wi-?Fi|WLAN|802' } |
        Select-Object -First 1
      if ($null -eq $a) { exit 0 }
      $p = Get-NetConnectionProfile -InterfaceAlias $a.Name -ErrorAction SilentlyContinue | Select-Object -First 1
      $name = if ($p) { [string]$p.Name } else { $null }
      [pscustomobject]@{
        present = $true
        connected = ($a.Status -eq 'Up' -or $null -ne $p)
        name = $name
      } | ConvertTo-Json -Compress
    `], { windowsHide: true, timeout: 12000 }, (e2, out2) => {
      let info = null;
      try { info = JSON.parse(out2); } catch { /* 查询失败时保留最后有效状态 */ }
      if (info?.present) return done({ connected: !!info.connected, ssid: info.name || null, signal: null });
      done({ connected: false, unknown: true });
    });
    // 系统禁用位置权限时 netsh 每次都会失败：记住 5 分钟，期间直接走免权限回退
    if (Date.now() < netSkipNetshUntil) return fallback();
    execFile('netsh', ['wlan', 'show', 'interfaces'], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      if (err) { netSkipNetshUntil = Date.now() + 5 * 60 * 1000; return fallback(); }
      // 行首锚定：否则 /SSID:/ 会命中 "BSSID" 行，把 MAC 当成 SSID
      const m = stdout && /^[ \t]*SSID[ \t]*:[ \t]*(.+)$/m.exec(stdout);
      const ssid = m && m[1].trim();
      if (ssid) {
        const signal = /信号\s*:\s*(\d+)%|Signal\s*:\s*(\d+)%/.exec(stdout);
        return done({ connected: true, ssid, signal: signal ? +(signal[1] || signal[2]) : null });
      }
      fallback();
    });
  });
  return netPending;
}
ipcMain.handle('get-network-info', networkInfo);

// ---------- 控制中心：快捷状态 / 音量 / 亮度 ----------
const ps = (args, timeout = 8000) => new Promise((resolve) => {
  require('child_process').execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args],
    { windowsHide: true, timeout }, (err, stdout) => resolve(err ? null : stdout.trim()));
});
let quickCache = null, quickCacheTs = 0, quickPending = null;
function computeQuick() {
  if (quickPending) return quickPending; // 并发请求合并：一次刷新只跑一轮子进程
  quickPending = (async () => {
    const [net, bt, vol, bri] = await Promise.all([
      networkInfo(),
      ps(['-Command', "(Get-PnpDevice -Class Bluetooth -Status OK -ErrorAction SilentlyContinue | Measure-Object).Count"]),
      ps(['-File', path.join(__dirname, 'scripts', 'audio.ps1'), '-Action', 'get']),
      ps(['-Command', "(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue).CurrentBrightness"]),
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
    return quickCache;
  })().catch((e) => { quickPending = null; console.error('[quick]', e); return quickCache; });
  return quickPending;
}
ipcMain.handle('get-quick-state', () => (quickCache && Date.now() - quickCacheTs < 15000) ? quickCache : computeQuick());
ipcMain.handle('set-volume', (_e, v) => {
  const val = Math.max(0, Math.min(100, v | 0));
  if (quickCache) quickCache.volume = val; // 立即回写，避免面板轮询拿旧值把滑杆弹回去
  return ps(['-File', path.join(__dirname, 'scripts', 'audio.ps1'), '-Action', 'set', '-Value', String(val)]);
});
ipcMain.handle('set-brightness', (_e, v) => {
  const val = Math.max(0, Math.min(100, v | 0));
  if (quickCache) quickCache.brightness = val;
  return ps(['-Command', `(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods).WmiSetBrightness(1, ${val})`]);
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

// 壁纸整文件 base64 较大（视频可能上百 MB）：按 路径+修改时间+大小 缓存，避免每次设置变更都重读磁盘
let wallCache = { key: '', value: null };
ipcMain.handle('get-wallpaper-data', () => {
  if (!config.wallpaper || !fs.existsSync(config.wallpaper)) return null;
  let st;
  try { st = fs.statSync(config.wallpaper); } catch { return null; }
  const key = `${config.wallpaper}|${st.mtimeMs}|${st.size}`;
  if (wallCache.key === key) return wallCache.value;
  const ext = path.extname(config.wallpaper).toLowerCase();
  const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm' }[ext] || 'application/octet-stream';
  const data = fs.readFileSync(config.wallpaper).toString('base64');
  wallCache = { key, value: { mime, data, isVideo: ext === '.mp4' || ext === '.webm' } };
  return wallCache.value;
});

// ---------- 生命周期 ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { win.restore(); win.show(); sendToBottom(); } });
  app.whenReady().then(() => {
    if (process.env.SMOKE_TEST) config.glass = false; // 自检强制清透态
    createWindow();
    createTray();
    extractIcons(scanApps());
    computeQuick();
    // 最小化到任务栏时没人看面板：跳过周期采集，避免后台白跑 PowerShell/netsh
    setInterval(() => { if (!win || win.isDestroyed() || win.isMinimized()) return; computeQuick(); }, 30000);
    screen.on('display-metrics-changed', resizeAll);
    powerMonitor.on('resume', resizeAll);
    globalShortcut.register('CommandOrControl+Alt+M', () => { if (win) { win.restore(); win.show(); win.focus(); sendToBottom(); } });
    globalShortcut.register('CommandOrControl+Alt+H', () => {
      if (!win) return;
      if (win.isMinimized() || !win.isVisible()) { win.restore(); win.show(); sendToBottom(); }
      else win.minimize();
    });

    if (process.env.SMOKE_TEST && process.env.SMOKE_DOCK) {
      setTimeout(() => { win.webContents.executeJavaScript("document.querySelector('#set-dock-edit').click(); true"); }, 8000);
      setTimeout(async () => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(__dirname, 'preview-dockedit.png'), img.toPNG()); } catch (e) {} console.log('[smoke] dock done'); app.quit(); }, 10000);
    } else if (process.env.SMOKE_TEST && process.env.SMOKE_CONTROL) {
      setTimeout(() => { win.webContents.executeJavaScript("document.querySelector('#btn-control').click(); true"); }, 8000);
      setTimeout(async () => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(__dirname, 'preview-control.png'), img.toPNG()); } catch (e) {} console.log('[smoke] control done'); app.quit(); }, 10000);
    } else if (process.env.SMOKE_TEST && process.env.SMOKE_ORGANIZE) {
      // 回归自检：800ms 长按 → 整理模式 / 菜单，拖拽排序，桌面空白右键菜单
      const before = JSON.stringify({ dockApps: config.dockApps ?? null, folderApps: config.folderApps ?? null, videoApps: config.videoApps ?? null });
      const js = (c) => win.webContents.executeJavaScript(c);
      const cap = async (name) => {
        try { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(__dirname, name), img.toPNG()); }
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
      setTimeout(async () => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(__dirname, 'preview-home.png'), img.toPNG()); } catch (e) {} }, 8000);
      setTimeout(() => drag(0.5, 0.2, 0.78), 11000); // 左滑 → 下一页
      setTimeout(() => drag(0.2, 0.5, 0.78), 12000); // 右滑 → 回首页
      setTimeout(() => win.focus(), 13000); // 真实激活路径
      setTimeout(() => click(0.38, 0.63), 14000); // 全部应用卡 → 开抽屉
      setTimeout(() => {
        win.webContents.executeJavaScript(
          "const i=document.querySelector('#drawer-search'); i.value='QQ'; i.dispatchEvent(new Event('input')); true"
        );
      }, 17000); // 抽屉搜索过滤
      setTimeout(() => {
        win.webContents.executeJavaScript("document.querySelectorAll('#scene-bar .scene-dot')[0].click(); document.querySelectorAll('#dock-freq .dock-item')[document.querySelectorAll('#dock-freq .dock-item').length-1].click(); true");
      }, 18500); // 强制回首页开抽屉（排除真实手势干扰）
      setTimeout(async () => {
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(path.join(__dirname, 'preview-drawer.png'), img.toPNG());
        } catch (e) { console.error(e); }
      }, 19000); // 抽屉开着的状态
      setTimeout(async () => {
        const r = await win.webContents.executeJavaScript(
          "JSON.parse(JSON.stringify(document.querySelector('#drawer-close').getBoundingClientRect()))"
        );
        const cx = Math.round(r.x + r.width / 2), cy = Math.round(r.y + r.height / 2);
        win.webContents.sendInputEvent({ type: 'mouseMove', x: cx, y: cy });
        win.webContents.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'left', clickCount: 1 });
        win.webContents.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'left', clickCount: 1 });
      }, 20000); // 点关闭按钮
      setTimeout(() => win.blur(), 21000); // 失焦沉底路径
      setTimeout(() => { win.webContents.executeJavaScript("document.querySelector('#btn-settings').click(); true"); }, 21500); // 齿轮 → 设置面板
      setTimeout(async () => {
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(path.join(__dirname, 'preview-control.png'), img.toPNG());
        } catch (e) { console.error(e); }
      }, 22000);
      setTimeout(() => { win.webContents.executeJavaScript("document.querySelector('#cc-app-settings').click(); true"); }, 22300);
      setTimeout(async () => {
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(path.join(__dirname, 'preview-settings.png'), img.toPNG());
        } catch (e) { console.error(e); }
      }, 23000);
      setTimeout(async () => {
        const r = await win.webContents.executeJavaScript(
          "JSON.parse(JSON.stringify(document.querySelector('#settings-close').getBoundingClientRect()))"
        );
        const cx = Math.round(r.x + r.width / 2), cy = Math.round(r.y + r.height / 2);
        win.webContents.sendInputEvent({ type: 'mouseMove', x: cx, y: cy });
        win.webContents.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'left', clickCount: 1 });
        win.webContents.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'left', clickCount: 1 });
      }, 24000);
      setTimeout(async () => {
        const r = await win.webContents.executeJavaScript(
          "JSON.parse(JSON.stringify(document.querySelector('#scene-add').getBoundingClientRect()))"
        );
        const cx = Math.round(r.x + r.width / 2), cy = Math.round(r.y + r.height / 2);
        win.webContents.sendInputEvent({ type: 'mouseMove', x: cx, y: cy });
        win.webContents.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'left', clickCount: 1 });
        win.webContents.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'left', clickCount: 1 });
      }, 24300); // 新建拓展页
      setTimeout(async () => {
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(path.join(__dirname, 'preview-ext.png'), img.toPNG());
        } catch (e) { console.error(e); }
      }, 25000);
      setTimeout(() => { config.pages = JSON.parse(pagesBefore); saveConfig(config); }, 25500);
      setTimeout(async () => {
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(path.join(__dirname, 'preview.png'), img.toPNG());
          console.log('[smoke] previews saved');
        } catch (e) { console.error('[smoke] capture failed', e); }
        console.log('[smoke] done');
        app.quit();
      }, 26000);
    }
  });
  app.on('window-all-closed', () => { /* 常驻托盘 */ });
  app.on('will-quit', () => globalShortcut.unregisterAll());
}