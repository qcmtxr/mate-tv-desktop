'use strict';
// 主进程配置模块：userData 定位、配置读取、原子写入、150ms 防抖、设置默认值与入参校验。
// 只依赖注入的 app 与 fs/path；不直接 require('electron')，便于组合根按生命周期初始化。
const path = require('path');
const fs = require('fs');

const MAX_PATH_LEN = 1024, MAX_NAME_LEN = 256, MAX_PAGES = 24, MAX_PAGE_APPS = 64;
const SETTING_BOOL = new Set(['fullscreen', 'glass', 'glow', 'aiAgent', 'autostart', 'lyrics', 'showTimeWeather']);
const SETTING_INT = new Set(['lastPage', 'defaultScene']);
const SETTING_LIST = new Set(['removedCards', 'dockApps', 'folderApps', 'videoApps', 'musicApps']);
const SETTING_DEFAULTS = { glass: false, glow: true, defaultScene: 'home', fullscreen: true, lyrics: true, showTimeWeather: true };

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

// 首页 bento 栅格：4 列（单列 238×238，音乐卡占 2 列 = 502）。卡片注册表目前含 music 与 folder 两类，
// folder 实例按 zone 绑定既有应用列表（video → videoApps/影视，folder → folderApps/常用）。
const HOME_LAYOUT_MAX = 4;
const DEFAULT_HOME_LAYOUT = Object.freeze([
  Object.freeze({ id: 'music', type: 'music', span: 2 }),
  Object.freeze({ id: 'video', type: 'folder', span: 1, title: '影视', zone: 'video', cols: 3 }),
  Object.freeze({ id: 'folder', type: 'folder', span: 1, title: '常用', zone: 'folder', cols: 3 }),
]);
function homeDefaultLayout() {
  return DEFAULT_HOME_LAYOUT.map((c) => ({ ...c }));
}
// 首页卡片布局：严格白名单；非法整体忽略（返回 null），不覆盖已有布局
function sanitizeHomeLayout(v) {
  if (!Array.isArray(v) || v.length < 1 || v.length > HOME_LAYOUT_MAX) return null;
  const out = [], ids = new Set(), zones = new Set();
  let spanSum = 0;
  for (const raw of v) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !isStr(raw.type)) return null;
    if (raw.type === 'music') {
      if (raw.id !== 'music' || ids.has('music')) return null;
      ids.add('music'); out.push({ id: 'music', type: 'music', span: 2 }); spanSum += 2;
    } else if (raw.type === 'folder') {
      if (raw.span !== undefined && raw.span !== 1) return null;
      const zone = raw.zone;
      if (zone !== 'video' && zone !== 'folder') return null;
      if (zones.has(zone)) return null;
      zones.add(zone);
      const id = isStr(raw.id) && /^[a-z0-9_-]{1,24}$/.test(raw.id) ? raw.id : zone;
      if (ids.has(id)) return null;
      ids.add(id);
      const defTitle = zone === 'video' ? '影视' : '常用';
      const title = isStr(raw.title) ? (stripCtrl(raw.title).slice(0, 12) || defTitle) : defTitle;
      // 两类文件夹卡统一 3×3（54px 图标）；cols 保留在配置结构中，渲染层按 zone 取应用列表。
      out.push({ id, type: 'folder', span: 1, title, zone, cols: 3 }); spanSum += 1;
    } else {
      return null; // 未知卡片类型：忽略整次提交，避免写坏布局
    }
  }
  if (spanSum > 4) return null;
  return out;
}
// 启动迁移：优先使用有效 homeLayout；缺失时按默认布局套用旧 removedCards（wide → video）
function normalizeHomeLayout(config) {
  const ok = sanitizeHomeLayout(config && config.homeLayout);
  if (ok) return ok;
  const removed = new Set(Array.isArray(config && config.removedCards) ? config.removedCards : []);
  const legacyKey = { music: 'music', video: 'wide', folder: 'folder' };
  const list = DEFAULT_HOME_LAYOUT.filter((c) => !removed.has(legacyKey[c.id])).map((c) => ({ ...c }));
  return sanitizeHomeLayout(list) || homeDefaultLayout();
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

// 全屏模式：铺满整屏（覆盖任务栏区域）+ 隐藏任务栏。默认开启；兼容旧配置键 hideTaskbar
function fullscreenOn(config) {
  if (typeof config.fullscreen === 'boolean') return config.fullscreen;
  if (typeof config.hideTaskbar === 'boolean') return config.hideTaskbar;
  return SETTING_DEFAULTS.fullscreen;
}

// 设置面板/托盘读取的默认值视图；autostart 由调用方从系统登录项读取
function currentSettings(config, autostart) {
  return {
    glass: config.glass === true,
    glow: config.glow !== false,
    defaultScene: config.defaultScene || SETTING_DEFAULTS.defaultScene,
    autostart: !!autostart,
    fullscreen: fullscreenOn(config),
    wallpaper: config.wallpaper || null,
    aiAgent: config.aiAgent || null,
    pages: config.pages || [],
    homeLayout: Array.isArray(config.homeLayout) ? config.homeLayout : homeDefaultLayout(),
    removedCards: config.removedCards || [],
    lastPage: config.lastPage || 0,
    dockApps: config.dockApps || null,
    folderApps: config.folderApps || null,
    videoApps: config.videoApps || null,
    musicApps: config.musicApps || null,
    lyrics: config.lyrics !== false, // 歌词匹配（联网 LRCLIB）默认开启，设置面板可关闭
    showTimeWeather: config.showTimeWeather !== false, // 左上时间天气胶囊（长按/右键可删除，恢复全部可找回）
  };
}

function createConfig(app, env = process.env) {
  // 开发态与打包态共用同一 userData；自检可通过 SMOKE_USERDATA 指定独立目录：
  // 不打扰正在运行的真实实例，也不读写真实配置与图标缓存
  // SMOKE_USERDATA 始终只用于自检/隔离运行（不依赖 SMOKE_TEST，方便以真实模式复现）
  if (env.SMOKE_USERDATA) app.setPath('userData', env.SMOKE_USERDATA);
  else app.setPath('userData', path.join(app.getPath('appData'), 'mate-tv-desktop'));
  const configPath = path.join(app.getPath('userData'), 'config.json');

  function loadConfig() {
    try { return JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch { return {}; }
  }
  const config = loadConfig();
  config.homeLayout = normalizeHomeLayout(config);
  // 落盘合并：翻页/使用记录是高频操作，150ms 防抖合批，退出前强制落盘（见 flush）
  let saveTimer = null;
  function writeConfigNow() {
    const tmp = configPath + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
      fs.renameSync(tmp, configPath); // Node 在 Windows 上带 REPLACE_EXISTING，可直接覆盖
    } catch (e) { console.error('[config] save failed', e); }
  }
  function saveConfig() { // 落盘统一写最新 config；调用方可继续传 config 作占位实参，函数不再声明形参
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; writeConfigNow(); }, 150);
  }
  function flush() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; writeConfigNow(); }
  }
  return { configPath, config, loadConfig, saveConfig, writeConfigNow, flush };
}

module.exports = {
  createConfig,
  SETTING_BOOL, SETTING_INT, SETTING_LIST, SETTING_DEFAULTS,
  MAX_PATH_LEN, MAX_NAME_LEN, MAX_PAGES, MAX_PAGE_APPS,
  isStr, clampInt, stripCtrl, validPathList, sanitizePages,
  HOME_LAYOUT_MAX, DEFAULT_HOME_LAYOUT, homeDefaultLayout, sanitizeHomeLayout, normalizeHomeLayout,
  fullscreenOn, currentSettings,
};
