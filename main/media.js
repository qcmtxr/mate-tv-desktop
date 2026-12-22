'use strict';
// 音乐卡数据通道：原生助手进程（scripts/matetv-helper.exe）推送的 Windows SMTC 状态与冒烟 MEDIA_MOCK。
// 元数据变化才推整行状态（含封面），进度单独走轻量 progress 行（≤1Hz）；暂停进度保护留在主进程。
function createMedia({ getWindow, safeHandle, pngEncode, helper }) {
  // SMOKE_MEDIA：用可控假数据验证播放态 UI、进度增量更新与命令链路，不启动真实子进程。
  const MEDIA_MOCK = (process.env.SMOKE_TEST && process.env.SMOKE_MEDIA) ? (() => {
    const px = Buffer.alloc(24 * 24 * 4);
    for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
      const o = (y * 24 + x) * 4;
      px[o] = 90 + x * 6; px[o + 1] = 70 + y * 4; px[o + 2] = 190; px[o + 3] = 255;
    }
    const thumb = 'data:image/png;base64,' + pngEncode(24, 24, px).toString('base64');
    const noThumb = !!process.env.SMOKE_MEDIA_NO_THUMB; // 模拟无封面、无歌手的通用播放器（如浏览器视频）
    const noTimeline = !!process.env.SMOKE_MEDIA_NO_TIMELINE; // 模拟不上报时间轴的播放器（如网易云音乐 SMTC）
    const tl = (pos, dur) => noTimeline ? { pos: 0, dur: 0 } : { pos, dur };
    if (process.env.SMOKE_MEDIA_LONG_TITLE) return {
      has: true, status: 'playing',
      title: '这是一首名字特别特别长的测试歌曲用来验证单行省略效果',
      artist: '一位名字同样很长的测试歌手', album: '超长专辑名称测试',
      app: 'MockPlayer', canNext: true, canPrev: true, canPlayPause: true,
      ...tl(65000, 245000), thumb,
    };
    return noThumb ? {
      has: true, status: 'playing', title: '示例视频标题', artist: '', album: '',
      app: 'chrome.exe', canNext: true, canPrev: true, canPlayPause: true,
      ...tl(18000, 245000), thumb: '',
    } : {
      has: true, status: 'playing', title: '测试歌曲·起风了', artist: '测试歌手', album: '测试专辑',
      app: 'MockPlayer', canNext: true, canPrev: true, canPlayPause: true,
      ...tl(42000, 213000), thumb,
    };
  })() : null;
  let mediaMockIgnoreOnce = false;
  const noTimelineMock = () => !!process.env.SMOKE_MEDIA_NO_TIMELINE;
  let mediaMockTimer = null;
  const mediaState = { has: false };
  let mediaProgress = { pos: 0, dur: 0 };
  const mediaSend = (channel, payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isLoading()) win.webContents.send(channel, payload);
  };
  const mediaCombined = () => ({ ...mediaState, pos: Number(mediaProgress.pos) || 0, dur: Number(mediaProgress.dur) || 0 });
  const startMediaMock = () => {
    if (!MEDIA_MOCK || mediaMockTimer) return;
    // 模拟真实播放器：进度每秒推进 1s，只发轻量 progress 消息（不含封面）
    mediaMockTimer = setInterval(() => {
      if (!MEDIA_MOCK.has || MEDIA_MOCK.status !== 'playing') return;
      const dur = Math.max(0, Number(MEDIA_MOCK.dur) || 0);
      const pos = Math.max(0, Number(MEDIA_MOCK.pos) || 0);
      if (dur <= 0 || pos >= dur) return;
      MEDIA_MOCK.pos = Math.min(dur, pos + 1000);
      mediaSend('media-progress', { pos: MEDIA_MOCK.pos, dur });
    }, 1000);
  };
  const noMedia = !!process.env.SMOKE_NO_MEDIA;
  // MEDIA_MOCK 必须完全隔离真实播放器：系统通道也会拉起助手，不能让它推送真实 SMTC 覆盖假数据。
  const useHelper = !!(helper && helper.available && !noMedia && !MEDIA_MOCK);
  const smtc = (() => {
    const ingest = (s) => {
      if (!s || typeof s !== 'object') s = { has: false };
      if (s.unsupported) console.log('[smtc] Windows SMTC API unavailable; music card stays in launcher state');
      const meta = { ...s };
      delete meta.type;
      delete meta.unsupported;
      let pos = Math.max(0, Number(meta.pos) || 0);
      const dur = Math.max(0, Number(meta.dur) || 0);
      delete meta.pos;
      delete meta.dur;
      // 部分播放器（如 Edge 文件/网页音频）暂停时仍回传上次快照的 Position：
      // 同一曲目由 playing → paused 且仅回退几秒内，保留最后已知进度，避免暂停瞬间进度条倒退。
      const sameTrack = meta.has && mediaState.has
        && meta.title === mediaState.title && meta.artist === mediaState.artist
        && meta.album === mediaState.album && meta.app === mediaState.app;
      if (meta.status === 'paused' && mediaState.status === 'playing' && sameTrack && dur > 0
          && pos < mediaProgress.pos && mediaProgress.pos - pos <= 3000) {
        pos = Math.min(mediaProgress.pos, dur);
      }
      Object.keys(mediaState).forEach((k) => delete mediaState[k]);
      Object.assign(mediaState, meta);
      mediaProgress = { pos: dur > 0 ? Math.min(pos, dur) : pos, dur };
      if (process.env.SMOKE_TEST) console.log('[smtc] state', mediaState.has, mediaState.status || '-', mediaState.title || '-');
      mediaSend('media-state', mediaCombined());
    };
    if (useHelper) {
      helper.onState(ingest);
      helper.onProgress((p) => {
        mediaProgress = { pos: Math.max(0, Number(p.pos) || 0), dur: Math.max(0, Number(p.dur) || 0) };
        mediaSend('media-progress', mediaProgress);
      });
    }
    return {
      start() { if (useHelper) helper.start(); },
      state() { return mediaCombined(); },
      command(cmd) {
        if (!helper || !['toggle', 'play', 'pause', 'next', 'prev'].includes(cmd)) return false;
        return helper.command(cmd);
      },
      kill() { /* 助手生命周期由 main.js 统一管理 */ },
    };
  })();
  safeHandle('get-media-state', () => MEDIA_MOCK || smtc.state());
  safeHandle('media-command', (_e, cmd) => {
    if (!MEDIA_MOCK) return smtc.command(cmd);
    if (cmd === 'toggle' && process.env.SMOKE_MEDIA_IGNORE_ONCE && !mediaMockIgnoreOnce) {
      mediaMockIgnoreOnce = true; // 模拟忽略命令、不刷新状态的播放器：验证乐观更新会被回执校验纠正
      return true;
    }
    if (cmd === 'toggle') MEDIA_MOCK.status = MEDIA_MOCK.status === 'playing' ? 'paused' : 'playing';
    else if (cmd === 'play') MEDIA_MOCK.status = 'playing';
    else if (cmd === 'pause') MEDIA_MOCK.status = 'paused';
    else if (cmd === 'next') {
      MEDIA_MOCK.title = '第二首测试曲'; MEDIA_MOCK.artist = '另一个歌手'; MEDIA_MOCK.album = '测试专辑';
      MEDIA_MOCK.status = 'playing'; MEDIA_MOCK.pos = noTimelineMock() ? 0 : 5000; MEDIA_MOCK.dur = noTimelineMock() ? 0 : 198000;
    } else if (cmd === 'prev') {
      MEDIA_MOCK.title = '测试歌曲·起风了'; MEDIA_MOCK.artist = '测试歌手'; MEDIA_MOCK.album = '测试专辑';
      MEDIA_MOCK.status = 'playing'; MEDIA_MOCK.pos = noTimelineMock() ? 0 : 12000; MEDIA_MOCK.dur = noTimelineMock() ? 0 : 213000;
    } else return false;
    mediaSend('media-state', { ...MEDIA_MOCK });
    return true;
  });

  // 启动/退出由组合根按生命周期调用
  function start() {
    if (MEDIA_MOCK) startMediaMock();
    else if (useHelper) smtc.start();
  }
  function kill() {
    if (mediaMockTimer) { clearInterval(mediaMockTimer); mediaMockTimer = null; }
    smtc.kill();
  }
  return { MEDIA_MOCK, smtc, start, kill, startMediaMock };
}

module.exports = { createMedia };
