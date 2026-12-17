const { contextBridge, ipcRenderer } = require('electron');

// 订阅一律返回取消订阅函数：调用方（渲染层）可随时退订，避免重复订阅与残留回调。
// 不向渲染层暴露裸 ipcRenderer。
function subscribe(channel, cb) {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('desktop', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  getApps: () => ipcRenderer.invoke('get-apps'),
  getIcons: () => ipcRenderer.invoke('get-icons'),
  launchApp: (p, name) => ipcRenderer.invoke('launch-app', p, name),
  openPictures: () => ipcRenderer.invoke('open-pictures'),
  openVideos: () => ipcRenderer.invoke('open-videos'),
  openMusic: () => ipcRenderer.invoke('open-music'),
  getDeviceInfo: () => ipcRenderer.invoke('get-device-info'),
  getNetworkInfo: () => ipcRenderer.invoke('get-network-info'),
  getQuickState: () => ipcRenderer.invoke('get-quick-state'),
  onQuickState: (cb) => subscribe('quick-state', cb),
  setVolume: (v) => ipcRenderer.invoke('set-volume', v),
  setBrightness: (v) => ipcRenderer.invoke('set-brightness', v),
  pushNotification: (n) => ipcRenderer.invoke('push-notification', n),
  getNotifications: () => ipcRenderer.invoke('get-notifications'),
  clearNotifications: () => ipcRenderer.invoke('clear-notifications'),
  markNotificationsRead: () => ipcRenderer.invoke('mark-notifications-read'),
  onNotificationsChanged: (cb) => subscribe('notifications-changed', cb),
  recordUsage: (u) => ipcRenderer.invoke('record-usage', u),
  getUsage: () => ipcRenderer.invoke('get-usage'),
  removeUsage: (p) => ipcRenderer.invoke('remove-usage', p),
  onUsageChanged: (cb) => subscribe('usage-changed', cb),
  onOpenSettings: (cb) => subscribe('open-settings', cb),
  getDisplayInfo: () => ipcRenderer.invoke('get-display-info'),
  onDisplayChanged: (cb) => subscribe('display-changed', cb),
  onGlassChanged: (cb) => subscribe('glass-changed', cb),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSetting: (key, val) => ipcRenderer.invoke('set-setting', key, val),
  clearWallpaper: () => ipcRenderer.invoke('clear-wallpaper'),
  onSettingsChanged: (cb) => subscribe('settings-changed', cb),
  showOriginalDesktop: () => ipcRenderer.invoke('show-original-desktop'),
  setPages: (pages) => ipcRenderer.invoke('set-pages', pages),
  copyText: (t) => ipcRenderer.invoke('copy-text', t),
  editAction: (action) => ipcRenderer.invoke('edit-action', action),
  pickWallpaper: () => ipcRenderer.invoke('pick-wallpaper'),
  getWallpaperData: () => ipcRenderer.invoke('get-wallpaper-data'),
  onWallpaperChanged: (cb) => subscribe('wallpaper-changed', cb),
  onIconsReady: (cb) => subscribe('icons-ready', cb),
  // 音乐卡：Windows SMTC 媒体会话（当前播放/暂停/切歌；进度单独轻量推送，不带封面）
  getMediaState: () => ipcRenderer.invoke('get-media-state'),
  onMediaState: (cb) => subscribe('media-state', cb),
  onMediaProgress: (cb) => subscribe('media-progress', cb),
  mediaCommand: (cmd) => ipcRenderer.invoke('media-command', cmd),
  // 歌词：仅传曲目元数据，主进程联网匹配（渲染层不直接访问外网）
  getLyrics: (track) => ipcRenderer.invoke('get-lyrics', track),
});
