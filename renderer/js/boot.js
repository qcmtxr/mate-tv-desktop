// 舞台定标：设计基准 1536x864 DIP（= 1920x1080 物理 @125%），等比缩放到任意视口
function applyScale() {
  const s = innerWidth / 1536;
  const root = document.documentElement.style;
  root.setProperty('--s', s);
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