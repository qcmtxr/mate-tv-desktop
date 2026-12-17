'use strict';
// 主进程 Win32 窗口辅助：koffi 窗口置底、铺满物理屏、任务栏显隐、显示信息与全屏应用。
// BrowserWindow/Tray 的创建仍留在 main.js；这里只持有注入的 screen/getWindow/isFullscreen。
const koffi = require('koffi');

function createWin32({ screen, getWindow, isFullscreen }) {
  const user32 = koffi.load('user32.dll');
  const SetWindowPos = user32.func('bool __stdcall SetWindowPos(void* hwnd, void* after, int x, int y, int cx, int cy, uint32_t flags)');
  // 隐藏任务栏用：FindWindowW 定位任务栏窗口，ShowWindow 切换显隐
  const FindWindowW = user32.func('void* __stdcall FindWindowW(const wchar_t* cls, const wchar_t* name)');
  const ShowWindow = user32.func('bool __stdcall ShowWindow(void* hwnd, int cmd)');
  const SW_HIDE = 0, SW_SHOW = 5;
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
    // --tb 只用于 Dock 的贴底偏移（全屏时任务栏藏起来 → 0，布局本体不依赖它）
    const taskbar = isFullscreen() ? 0 : Math.max(0, d.size.height - d.workAreaSize.height);
    return { taskbar, width: d.size.width, height: d.size.height };
  }

  // Shell_TrayWnd = 主任务栏；Shell_SrayWnd = 副屏任务栏
  function setTaskbarHidden(hidden) {
    for (const cls of ['Shell_TrayWnd', 'Shell_SrayWnd']) {
      const h = FindWindowW(cls, null);
      if (!h) continue;
      try { ShowWindow(h, hidden ? SW_HIDE : SW_SHOW); }
      catch (e) { console.error('[taskbar] show/hide failed', e); }
    }
  }

  function resizeAll() {
    const win = getWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    fillScreen(); // 铺满整屏（含沉底）
    win.webContents.send('display-changed', displayInfo());
  }

  function applyFullscreen() {
    setTaskbarHidden(isFullscreen());
    // 工作区变化是异步的，等它生效后再铺屏并通知渲染层重排
    setTimeout(() => {
      fillScreen();
      const win = getWindow();
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('display-changed', displayInfo());
    }, 300);
  }

  return { sendToBottom, fillScreen, displayInfo, setTaskbarHidden, resizeAll, applyFullscreen };
}

module.exports = { createWin32 };
