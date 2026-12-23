'use strict';
// 主进程 Win32 窗口辅助：koffi 窗口置底、铺满物理屏、任务栏自动隐藏、显示信息与全屏应用。
// BrowserWindow/Tray 的创建仍留在 main.js；这里只持有注入的 screen/getWindow/isFullscreen。
const koffi = require('koffi');
const fs = require('fs');
const path = require('path');

function createWin32({ screen, getWindow, isFullscreen, getTaskbarBaseline }) {
  const user32 = koffi.load('user32.dll');
  const SetWindowPos = user32.func('bool __stdcall SetWindowPos(void* hwnd, void* after, int x, int y, int cx, int cy, uint32_t flags)');
  const FindWindowW = user32.func('void* __stdcall FindWindowW(const wchar_t* cls, const wchar_t* name)');
  const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void* hwnd)');
  const ShowWindow = user32.func('bool __stdcall ShowWindow(void* hwnd, int cmd)');
  const SW_SHOW = 5, SW_RESTORE = 9;
  const HWND_BOTTOM = 1;
  const SWP_NOACTIVATE = 0x0010, SWP_SHOWWINDOW = 0x0040, SWP_NOMOVE = 0x0001, SWP_NOSIZE = 0x0002;

  function hwndOf(w) { return w.getNativeWindowHandle().readBigUInt64LE(0); }
  function sendToBottom() {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    SetWindowPos(hwndOf(win), HWND_BOTTOM, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE);
  }

  // 铺满整屏：窗口创建时会被系统按工作区钳制（1536×864 → 1542×819），
  // setBounds 走 DIP 且能突破这个钳制，SetWindowPos 对被钳住的窗口无效——
  // 实测 setBounds(1536×864) 后 contentSize 正好 1536×864（= 1920×1080 物理像素）
  function fillScreen() {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    const d = screen.getPrimaryDisplay();
    win.setBounds({ x: 0, y: 0, width: d.size.width, height: d.size.height });
    sendToBottom();
  }

  function displayInfo() {
    const d = screen.getPrimaryDisplay();
    // --tb 只用于 Dock 的贴底偏移（全屏时任务栏自动隐藏，工作区即整屏 → 0，布局本体不依赖它）
    const taskbar = isFullscreen() ? 0 : Math.max(0, d.size.height - d.workAreaSize.height);
    return { taskbar, width: d.size.width, height: d.size.height };
  }

  // 任务栏「自动隐藏」：SHAppBarMessage(ABM_SETSTATE) 切系统自带的自动隐藏，
  // 鼠标移到屏幕底边即可唤出任务栏（不再用 ShowWindow(SW_HIDE) 硬藏）。
  // 首次启用时由主进程从 config 取出持久化的原始状态（强杀/崩溃后仍准确），关闭全屏 / 退出时原样还原。
  const shell32 = koffi.load('shell32.dll');
  const SHAppBarMessage = shell32.func('uintptr_t __stdcall SHAppBarMessage(uint32_t msg, void* pData)');
  const ABM_GETSTATE = 4, ABM_SETSTATE = 10, ABS_AUTOHIDE = 1;
  const ABD_SIZE = process.arch === 'x64' ? 48 : 36;
  const ABD_LPARAM = process.arch === 'x64' ? 40 : 32;
  function appBarState() {
    const abd = Buffer.alloc(ABD_SIZE);
    abd.writeUInt32LE(ABD_SIZE, 0);
    return Number(SHAppBarMessage(ABM_GETSTATE, abd)) >>> 0;
  }
  function setAppBarState(state) {
    const abd = Buffer.alloc(ABD_SIZE);
    abd.writeUInt32LE(ABD_SIZE, 0);
    if (ABD_SIZE === 48) abd.writeBigUInt64LE(BigInt(state >>> 0), ABD_LPARAM);
    else abd.writeUInt32LE(state >>> 0, ABD_LPARAM);
    SHAppBarMessage(ABM_SETSTATE, abd);
  }
  // 旧版用 ShowWindow(SW_HIDE) 硬藏任务栏，崩溃/强杀会留下隐藏窗口；
  // 自动隐藏依赖任务栏窗口本身可见，启动前补一次显隐修复
  function ensureTaskbarVisible() {
    for (const cls of ['Shell_TrayWnd', 'Shell_SrayWnd']) {
      const h = FindWindowW(cls, null);
      if (h && !IsWindowVisible(h)) {
        try { ShowWindow(h, SW_SHOW); } catch (e) { console.error('[taskbar] show failed', e); }
      }
    }
  }
  let originalTaskbarState = null;
  function setTaskbarAutoHide(enable) {
    try {
      if (originalTaskbarState === null) originalTaskbarState = getTaskbarBaseline ? getTaskbarBaseline(appBarState()) : appBarState();
      if (enable) ensureTaskbarVisible();
      // 保留用户原有的 ABS_ALWAYSONTOP 等位，只叠加 / 还原自动隐藏
      const target = enable ? (originalTaskbarState | ABS_AUTOHIDE) : originalTaskbarState;
      if (appBarState() !== target) setAppBarState(target);
    } catch (e) { console.error('[taskbar] autohide failed', e); }
  }

  function resizeAll() {
    const win = getWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    fillScreen(); // 铺满整屏（含沉底）
    win.webContents.send('display-changed', displayInfo());
  }

  // ---------- 已运行窗口唤醒：点击 Dock/图标时先还原已有窗口，而不是再启动一个新实例 ----------
  const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(void *hwnd, intptr_t lParam)');
  const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc *callback, intptr_t lParam)');
  const IsIconic = user32.func('bool __stdcall IsIconic(void *hwnd)');
  const GetWindow = user32.func('void *__stdcall GetWindow(void *hwnd, uint32_t cmd)');
  const GetWindowTextLengthW = user32.func('int __stdcall GetWindowTextLengthW(void *hwnd)');
  const GetClassNameW = user32.func('int __stdcall GetClassNameW(void *hwnd, void *buf, int n)');
  // explorer.exe 同时持有桌面 Progman / 任务栏 Shell_TrayWnd / 缩略图辅助窗等壳层窗口：
  // 这些不是应用窗口，若参与匹配会抢占正常 Folder 窗口（桌面面积最大，必被选中）。
  // 覆盖 Win10/Win11 主副任务栏与常见 Shell 辅助窗类；另有面积阈值兜底漏网类名。
  const SHELL_CLASSES = new Set(['progman', 'workerw', 'shell_traywnd', 'shell_sraywnd', 'shell_secondarytraywnd',
    'thumbnaildevicehelperwnd', 'edgeuiinputtopwndclass', 'dummydwmlistenerwindow',
    'xamlexplorerhostislandwindow', 'foregroundstaging', 'applicationmanager_desktopshellwindow']);
  function isShellWindow(hwnd) {
    try {
      const b = Buffer.alloc(512);
      const n = GetClassNameW(hwnd, b, 256);
      return SHELL_CLASSES.has(b.toString('utf16le', 0, n * 2).toLowerCase());
    } catch { return false; }
  }
  const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(void *hwnd, uint32_t *pid)');
  const GetForegroundWindow = user32.func('void *__stdcall GetForegroundWindow()');
  const GetWindowPlacement = user32.func('bool __stdcall GetWindowPlacement(void *hwnd, void *lpwndpl)');
  // 窗口「正常态」面积：最小化窗口 GetWindowRect 只有 159×32 的图标位，
  // 必须读 WINDOWPLACEMENT.rcNormalPosition（偏移 28）才是还原后的真实尺寸
  function normalArea(hwnd) {
    const b = Buffer.alloc(44);
    b.writeUInt32LE(44, 0);
    try { if (!GetWindowPlacement(hwnd, b)) return 0; } catch { return 0; }
    return Math.max(0, b.readInt32LE(36) - b.readInt32LE(28)) * Math.max(0, b.readInt32LE(40) - b.readInt32LE(32));
  }
  const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(void *hwnd)');
  const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(void *hwnd)');
  const SetFocus = user32.func('void *__stdcall SetFocus(void *hwnd)');
  const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32_t idAttach, uint32_t idAttachTo, bool fAttach)');
  const SwitchToThisWindow = user32.func('void __stdcall SwitchToThisWindow(void *hwnd, bool altTab)');
  const kernel32 = koffi.load('kernel32.dll');
  const OpenProcess = kernel32.func('void *__stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)');
  const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void *handle)');
  const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(void *process, uint32_t flags, void *name, uint32_t *size)');
  const GetCurrentThreadId = kernel32.func('uint32_t __stdcall GetCurrentThreadId()');

  function processImageOf(hwnd) {
    try {
      const pidBuf = Buffer.alloc(4);
      GetWindowThreadProcessId(hwnd, pidBuf);
      const pid = pidBuf.readUInt32LE(0);
      if (!pid) return '';
      const h = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
      if (!h) return '';
      try {
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32LE(1024, 0);
        const nameBuf = Buffer.alloc(2048);
        if (!QueryFullProcessImageNameW(h, 0, nameBuf, lenBuf)) return '';
        const n = Math.min(lenBuf.readUInt32LE(0), 1024);
        return nameBuf.toString('utf16le', 0, n * 2);
      } finally {
        try { CloseHandle(h); } catch { /* 已退出 */ }
      }
    } catch { return ''; }
  }

  // targetPath 为快捷方式解析出的目标 exe。按完整进程映像路径匹配可见顶层窗口（防止误唤醒同名 exe）；
  // 找到后还原并实际置前，只有前台窗口确实切到目标才返回 true，否则回退 shell.openPath。
  const canonicalMemo = new Map();
  function canonicalPath(p) {
    const raw = String(p || '').trim();
    if (!raw) return '';
    const hit = canonicalMemo.get(raw);
    if (hit !== undefined) return hit;
    let out = raw;
    try { out = fs.realpathSync.native(raw); } catch { /* 文件不存在时仍按规范化路径比较 */ }
    const key = path.win32.normalize(out).replace(/\\+$/, '').toLowerCase();
    if (canonicalMemo.size > 2048) canonicalMemo.clear();
    canonicalMemo.set(raw, key);
    return key;
  }
  function activateRunningWindow(targetPath) {
    if (!targetPath || !/\.exe$/i.test(targetPath)) return false;
    const wanted = new Set([canonicalPath(targetPath)]);
    let hit = null, best = null, bestArea = 0;
    try {
      EnumWindows((hwnd) => {
        if (!hwnd || !IsWindowVisible(hwnd)) return true;
        if (GetWindow(hwnd, 4)) return true; // GW_OWNER：跳过弹层/附属窗
        if (isShellWindow(hwnd)) return true; // 先排掉 shell/桌面窗口，避免无谓的 OpenProcess + realpath I/O
        const winExe = processImageOf(hwnd);
        if (!winExe || !wanted.has(canonicalPath(winExe))) return true;
        const area = normalArea(hwnd);
        if (area > 0 && area < 10000) return true; // 1×1 辅助窗等：正常应用窗口远大于 100×100
        if (!hit) hit = hwnd;
        // 同进程可能有多个有标题窗口（如 Trae CN 62×62 辅助窗标题也叫 "Trae CN"）：
        // 主窗口 = 正常态面积最大的有标题窗口，遍历全部候选再定，不取第一个
        if (GetWindowTextLengthW(hwnd) > 0) {
          if (area > bestArea) { bestArea = area; best = hwnd; }
        }
        return true;
      }, 0);
    } catch { return false; }
    hit = best || hit;
    if (!hit) return false;
    try {
      const fg0 = GetForegroundWindow();
      const curTid = GetCurrentThreadId();
      const tidOf = (h) => { const pid = Buffer.alloc(4); return h ? GetWindowThreadProcessId(h, pid) : 0; };
      const attached = [];
      const attach = (a, b) => {
        if (!a || !b || a === b) return;
        try { if (AttachThreadInput(a, b, true)) attached.push([a, b]); } catch { /* 跨桌面/无权限时跳过 */ }
      };
      attach(curTid, fg0 ? tidOf(fg0) : 0);
      attach(curTid, tidOf(hit));
      try {
        if (IsIconic(hit)) ShowWindow(hit, SW_RESTORE); // 还原最小化窗口
        BringWindowToTop(hit);
        SetForegroundWindow(hit);
        SetFocus(hit);
      } finally {
        for (const [a, b] of attached) { try { AttachThreadInput(a, b, false); } catch { /* 已分离 */ } }
      }
      if (GetForegroundWindow() !== hit) {
        SwitchToThisWindow(hit, true);
        SetForegroundWindow(hit);
      }
      // SetForegroundWindow 受前台锁影响可能失败；以实际前台窗口校验，避免误报成功后再也不启动
      return GetForegroundWindow() === hit;
    } catch { return false; }
  }

  function applyFullscreen() {
    setTaskbarAutoHide(isFullscreen());
    // 工作区变化是异步的，等它生效后再铺屏并通知渲染层重排
    setTimeout(() => {
      fillScreen();
      const win = getWindow();
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('display-changed', displayInfo());
    }, 300);
  }

  return { sendToBottom, fillScreen, displayInfo, setTaskbarAutoHide, resizeAll, applyFullscreen, activateRunningWindow };
}

module.exports = { createWin32 };
