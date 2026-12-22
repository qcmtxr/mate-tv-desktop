'use strict';
// 主进程系统通道：原生助手（matetv-helper.exe）、网络信息、控制中心快捷状态、音量/亮度与采集节拍。
// 与媒体 SMTC 通道共享同一助手进程；仅接收注入的 getWindow/safeHandle/helper，不直接依赖 Electron。
const { clampInt } = require('./config');

function createSystem({ getWindow, safeHandle, helper }) {
  // 助手请求层已负责慢查询排队、单请求超时、崩溃后延迟重启。
  const sys = {
    request(cmd, timeout = 8000) {
      return helper ? helper.request(cmd, timeout) : Promise.resolve(null);
    },
    kill() {}, // 助手生命周期由 main.js 统一管理
  };
  const controlSys = sys;

  // 实时网络状态：走助手 net 命令（Get-NetConnectionProfile 免权限）；30s 内复用结果 + 合并并发请求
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
  // ---------- 控制中心：快捷状态 / 音量 / 亮度 ----------
  let quickCache = null, quickCacheTs = 0, quickPending = null;
  function computeQuick() {
    if (quickPending) return quickPending; // 并发请求合并：一次刷新只跑一轮查询
    quickPending = (async () => {
      const [net, bt, vol, bri] = await Promise.all([
        networkInfo(),
        sys.request('bt', 15000),
        controlSys.request('vol'),
        controlSys.request('bri'),
      ]);
      quickCache = {
        net,
        bt: bt != null && +bt > 0,
        // 注意 \d：助手输出的是数字，之前写成 /^d+$/ 永远匹配失败
        volume: vol != null && /^\d+$/.test(vol) ? +vol : null,
        brightness: bri != null && /^\d+$/.test(bri) ? +bri : null,
      };
      quickCacheTs = Date.now();
      quickPending = null;
      // 结果主动推给渲染层，取代渲染层每 30s 轮询 getQuickState()（避免两路轮询叠加触发额外查询）
      const win = getWindow();
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isLoading()) {
        win.webContents.send('quick-state', quickCache);
      }
      return quickCache;
    })().catch((e) => { quickPending = null; console.error('[quick]', e); return quickCache; });
    return quickPending;
  }
  safeHandle('get-quick-state', () => {
    // 旧值立即返回，刷新在后台进行并推送；打开面板不再等待 net/bt 慢查询。
    if (!quickCache || Date.now() - quickCacheTs >= 15000) computeQuick();
    return quickCache || { net: { connected: false, unknown: true }, bt: false, volume: null, brightness: null };
  });
  safeHandle('set-volume', (_e, v) => {
    const val = clampInt(v, 0, 100);
    if (val === null) return false; // 非数值：拒绝，避免 NaN|0 落到 0 把音量打成静音
    if (quickCache) quickCache.volume = val; // 立即回写，避免面板轮询拿旧值把滑杆弹回去
    return controlSys.request('vol! ' + val, 4000);
  });
  safeHandle('set-brightness', (_e, v) => {
    const val = clampInt(v, 0, 100);
    if (val === null) return false;
    if (quickCache) quickCache.brightness = val;
    return controlSys.request('bri! ' + val, 4000);
  });

  // 首次采集延后（避免登录瞬间窗口绘制、图标缓存与助手冷启动抢 CPU）；
  // 最小化到任务栏时没人看面板：跳过周期采集；聚焦 30s 一轮，失焦/最小化降为 3min 一轮。
  let pollTimer = null;
  function bindWindow(win) {
    setTimeout(() => computeQuick(), 4000);
    const POLL_ACTIVE = 30000, POLL_IDLE = 3 * 60 * 1000;
    function schedule(delay) {
      pollTimer = setTimeout(() => {
        pollTimer = null;
        if (!win || win.isDestroyed()) return;
        const visible = !win.isMinimized() && win.isFocused();
        computeQuick();
        schedule(visible ? POLL_ACTIVE : POLL_IDLE);
      }, delay);
    }
    function reschedule(delay) {
      if (pollTimer) clearTimeout(pollTimer);
      schedule(delay);
    }
    schedule(POLL_IDLE);
    win.on('focus', () => reschedule(POLL_ACTIVE));
    win.on('show', () => { if (quickCache) computeQuick(); }); // 启动时的首次 show 不触发；之后从最小化恢复才刷新
  }

  function kill() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    sys.kill(); controlSys.kill();
  }
  return { bindWindow, kill, networkInfo, computeQuick };
}

module.exports = { createSystem };
