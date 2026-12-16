// 舞台定标：设计基准 1536×864（16:9 设计稿），等比缩放到当前屏幕的原生分辨率。
// 底层分辨率已是原生像素（main.js 强制 force-device-scale-factor=1，视口 = 物理像素），
// 这里只负责把设计稿按比例映射到原生画布。
function applyScale() {
  // 设计稿基准 1536×864（16:9）。只按宽度缩放时，超宽屏（21:9 等）纵向会被压扁、
  // 内容装不下而把 Dock 裁掉——因此缩放同时受高度约束，纵向不够就整体缩小保比例；
  // 横向富余的部分留给舞台边距（舞台宽度跟随视口），元素始终居中。
  const s = Math.min(innerWidth / 1536, innerHeight / 864);
  const root = document.documentElement.style;
  root.setProperty('--s', s);
  root.setProperty('--stage-w', (innerWidth / s) + 'px');
  root.setProperty('--stage-h', (innerHeight / s) + 'px');
}
applyScale();
addEventListener('resize', applyScale);

// 任务栏避让（主进程推送显示变化）
window.desktop.getDisplayInfo().then(info => {
  document.documentElement.style.setProperty('--tb', (info.taskbar || 0) + 'px');
});
window.desktop.onDisplayChanged?.(info => {
  document.documentElement.style.setProperty('--tb', (info.taskbar || 0) + 'px');
  applyScale();
});

import('./app.js');