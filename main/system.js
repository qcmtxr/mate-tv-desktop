'use strict';
// 主进程系统通道：sysinfo.ps1 常驻 PowerShell、网络信息、控制中心快捷状态、音量/亮度与采集节拍。
// 与媒体 SMTC 通道分开；仅接收注入的 getWindow/safeHandle/appRoot，不直接依赖 Electron。
const path = require('path');
const { spawn } = require('child_process');
const { clampInt } = require('./config');

function createSystem({ getWindow, safeHandle, appRoot }) {
  const scriptPath = path.join(appRoot, 'scripts', 'sysinfo.ps1').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');

  // 常驻 PowerShell 通道（scripts/sysinfo.ps1）替代历次 spawn。网络/蓝牙与控制查询分走两条通道：
  // 前者的慢查询不能把音量/亮度读取和设置堵在同一 stdin/stdout 队列尾部。
  function createSysChannel() {
    let proc = null, buf = '', queue = [];
    const start = () => {
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      proc = p;
      p.stdout.setEncoding('utf8');
      p.stdout.on('data', (d) => {
        if (proc !== p) return; // 旧进程迟到输出：超时解绑后不得再兑现给新队列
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
      p.stderr.resume(); // 防止警告堆积撑爆管道
      const drop = () => {
        if (proc !== p) return; // 旧进程退出：不要清掉新进程的状态
        const q = queue; queue = []; buf = ''; proc = null;
        q.forEach((j) => { clearTimeout(j.timer); j.resolve(null); });
      };
      p.on('exit', drop);
      p.on('error', drop);
      return p;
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
              resolve(null);
              // 超时即视为该通道失效：立刻解绑并清队，避免迟到输出兑现给后续请求；下次请求自动重启
              if (proc === p) {
                const q = queue; queue = []; buf = ''; proc = null;
                q.forEach((j) => { clearTimeout(j.timer); j.resolve(null); });
              }
              try { p.kill(); } catch { /* 已退出 */ }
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
  }
  const sys = createSysChannel();
  const controlSys = createSysChannel();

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
        // 注意 \d：PowerShell 输出的是数字，之前写成 /^d+$/ 永远匹配失败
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

  // 首次采集延后（避免登录瞬间窗口绘制、图标缓存与 PowerShell 启动抢 CPU）；
  // 最小化到任务栏时没人看面板：跳过周期采集；聚焦 30s 一轮，失焦/最小化降为 3min 一轮。
  function bindWindow(win) {
    setTimeout(() => computeQuick(), 4000);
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
  }

  function kill() { sys.kill(); controlSys.kill(); }
  return { bindWindow, kill, networkInfo, computeQuick };
}

module.exports = { createSystem };
