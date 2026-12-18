'use strict';
// 歌词匹配模块（0.1.7）：主进程内请求歌词开放接口，网络请求绝不进入渲染层。
// - 仅由渲染层在「播放态」按需调用 get-lyrics；按曲目（标题/歌手/专辑/时长秒）缓存，含无结果负缓存
// - 主源 LRCLIB：GET /api/get 精确匹配（duration 要求 ±2s）；404 后回退 GET /api/search 打分挑选
// - 兜底源 网易云音乐公开歌词接口（0.1.11）：LRCLIB 无结果时按 歌名+歌手 搜索候选、按标题/歌手/时长打分，
//   再取 /api/song/lyric 的 LRC；覆盖 LRCLIB 未收录的中文/独立音乐。仍只发歌名/歌手，不带账号与设备信息
// - 失败一律静默返回空，不重试风暴；单请求 8s 超时 + 512KB 响应上限；LRCLIB 429/503 遵守 Retry-After 冷却
// - 返回前统一经 main/t2s.js（OpenCC 映射）繁转简，歌词不因来源不同出现繁体/简体混排
// - SMOKE_TEST 下完全禁止联网：仅当 SMOKE_LYRICS 时返回固定 mock（SMOKE_LYRICS_PLAIN 返回无时间轴歌词）
const https = require('https');
const { toSimplified } = require('./t2s');

const MAX_TITLE = 200, MAX_ARTIST = 200, MAX_ALBUM = 200;
const MAX_LYRICS_LEN = 60000;
const CACHE_MAX = 40, TIMEOUT_MS = 8000, MAX_RESP_BYTES = 512 * 1024;
const EMPTY = Object.freeze({ synced: '', plain: '', duration: 0 });

// mock 歌词（仅冒烟）：每 4s 一句，SMOKE_MEDIA 初始进度 42s 落在 0:40 句，约 2s 后推进到 0:44 句
const MOCK_SYNCED = [
  '[00:00.00] 当夜色落在窗台',
  '[00:04.00] 风把故事轻轻翻开',
  '[00:08.00] 远处的灯火慢慢亮起来',
  '[00:12.00] 我们把心事写进节拍',
  '[00:16.00] 时间在耳边低声回响',
  '[00:20.00] 旋律沿着街道流淌',
  '[00:24.00] 每一句都落在心上',
  '[00:28.00] 把昨天轻轻放下',
  '[00:32.00] 让此刻停在身旁',
  '[00:36.00] 星光穿过云层的缝隙',
  '[00:40.00] 我们跟着节奏一起呼吸',
  '[00:44.00] 把未说完的话唱给你听',
  '[00:48.00] 让这首歌陪着你',
  '[00:52.00] 直到天明',
  '[00:56.00] 直到天明',
  '[01:00.00] 尾声',
  '[01:04.00] 当夜色落在窗台',
  '[01:08.00] 风把故事轻轻翻开',
  '[01:12.00] 远处的灯火慢慢亮起来',
  '[01:16.00] 我们把心事写进节拍',
].join('\n');
const MOCK_SYNCED_2 = [
  '[00:00.00] 第二首歌的第一句',
  '[00:04.00] 第二首歌的第二句',
  '[00:08.00] 第二首歌的第三句',
  '[00:12.00] 第二首歌的第四句',
  '[00:16.00] 第二首歌的第五句',
].join('\n');
const MOCK_PLAIN = [
  '当夜色落在窗台',
  '风把故事轻轻翻开',
  '远处的灯火慢慢亮起来',
  '我们把心事写进节拍',
  '时间在耳边低声回响',
  '旋律沿着街道流淌',
].join('\n');

function cleanText(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function sanitizeLyrics(s) {
  if (typeof s !== 'string') return '';
  return s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, MAX_LYRICS_LEN);
}
function pickRecord(rec) {
  if (!rec || typeof rec !== 'object' || rec.instrumental === true) return null;
  const synced = sanitizeLyrics(rec.syncedLyrics);
  const plain = sanitizeLyrics(rec.plainLyrics);
  if (!synced && !plain) return null;
  // duration 供无时间轴播放器（如网易云音乐）的卡片进度条作总时长估算
  const ds = Number(rec.duration);
  const duration = Number.isFinite(ds) && ds > 0 && ds <= 86400 ? Math.round(ds * 1000) : 0;
  return { synced, plain, duration };
}
// 搜索结果打分：有同步歌词优先、标题一致优先、时长接近（±2s 最佳）优先
function scoreRecord(rec, target) {
  const picked = pickRecord(rec);
  if (!picked) return -1;
  let score = (picked.synced ? 50 : 0) + (picked.plain ? 10 : 0);
  const want = target.title.toLowerCase();
  const got = String(rec.trackName || rec.name || '').toLowerCase();
  if (got === want) score += 20;
  else if (got && (got.includes(want) || want.includes(got))) score += 8;
  if (target.dur > 0 && Number.isFinite(Number(rec.duration))) {
    const diff = Math.abs(Number(rec.duration) - target.dur);
    if (diff <= 2) score += 30;
    else if (diff <= 5) score += 10;
    else score -= Math.min(20, diff / 2);
  }
  return score;
}

// 单次 HTTPS GET JSON（不跟随重定向；非 2xx / 超限 / 解析失败一律 { status: 0, body: null }）
function httpJson(url, userAgent, extraHeaders) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let req;
    try {
      const headers = { 'User-Agent': userAgent, Accept: 'application/json', ...(extraHeaders || {}) };
      req = https.get(url, { headers, timeout: TIMEOUT_MS }, (res) => {
        const status = res.statusCode || 0;
        const retryAfter = Number(res.headers && res.headers['retry-after']) || 0;
        if (status === 429 || status === 503) { res.resume(); finish({ status, body: null, retryAfter }); return; }
        if (status !== 200) { res.resume(); finish({ status, body: null, retryAfter }); return; }
        let size = 0;
        const chunks = [];
        res.on('data', (c) => {
          size += c.length;
          if (size > MAX_RESP_BYTES) { req.destroy(); finish({ status: 413, body: null, retryAfter }); return; }
          chunks.push(c);
        });
        res.on('end', () => {
          try { finish({ status, body: JSON.parse(Buffer.concat(chunks).toString('utf8')), retryAfter }); }
          catch { finish({ status: 0, body: null, retryAfter }); }
        });
        res.on('error', () => finish({ status: 0, body: null, retryAfter }));
      });
      req.on('timeout', () => { try { req.destroy(); } catch { /* 已销毁 */ } finish({ status: 0, body: null }); });
      req.on('error', () => finish({ status: 0, body: null }));
    } catch { finish({ status: 0, body: null }); }
  });
}

function normText(s) {
  return String(s || '').toLowerCase().replace(/[\s\-_.,!?，。！？、·'"“”‘’（）()\[\]【】]/g, '');
}
function artistTokens(s) {
  return String(s || '').toLowerCase().split(/[\s/、,;,&]+/).map(normText).filter(Boolean);
}
// 网易云候选曲目打分：歌名必须相同/包含，歌手有交集 +30，时长接近加分；同名不同歌手降权
function scoreNeteaseSong(song, track) {
  const got = normText(song.name), want = normText(track.title);
  if (!got || !want) return -1;
  let score = 0;
  if (got === want) score += 40;
  else if (got.includes(want) || want.includes(got)) score += 15;
  else return -1;
  const names = (Array.isArray(song.artists) ? song.artists : []).map((a) => normText(a && a.name)).filter(Boolean);
  const candAll = names.join(' ');
  const wantArt = normText(track.artist);
  let artistHit = false;
  for (const t of artistTokens(track.artist)) if (candAll.includes(t)) { artistHit = true; break; }
  if (!artistHit) for (const n of names) if (n && wantArt && (wantArt.includes(n) || n.includes(wantArt))) { artistHit = true; break; }
  if (artistHit) score += 30;
  else if (names.length) score -= 10;
  const dm = Number(song.duration); // 网易云返回毫秒
  const ds = Number.isFinite(dm) && dm > 0 ? dm / 1000 : 0;
  if (track.dur > 0 && ds > 0) {
    const diff = Math.abs(ds - track.dur);
    if (diff <= 3) score += 20;
    else if (diff <= 8) score += 5;
    else if (diff > 25) score -= 10;
  }
  return score;
}

function createLyrics({ safeHandle, getConfig, version }) {
  const userAgent = `MateTV-Desktop/${version || '0.1.7'} (Electron desktop launcher)`;
  const smoke = !!process.env.SMOKE_TEST;
  const cache = new Map(); // key -> { synced, plain }（含负缓存）
  const inflight = new Map(); // key -> Promise
  let cooldownUntil = 0;

  function remember(key, res) {
    cache.set(key, res);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return res;
  }

  async function fetchLrclib(track) {
    const qs = new URLSearchParams();
    qs.set('track_name', track.title);
    qs.set('artist_name', track.artist);
    if (track.album) qs.set('album_name', track.album);
    if (track.dur >= 1 && track.dur <= 3600) qs.set('duration', String(track.dur));
    const direct = await httpJson('https://lrclib.net/api/get?' + qs.toString(), userAgent);
    if (direct.status === 429 || direct.status === 503) {
      cooldownUntil = Date.now() + Math.max(5, direct.retryAfter || 15) * 1000;
      return null;
    }
    const hit = pickRecord(direct.body);
    if (hit) return hit;

    // 精确匹配 404（或时长/专辑对不上）：回退搜索，按标题 + 时长打分挑一条
    const sq = new URLSearchParams();
    sq.set('track_name', track.title);
    sq.set('artist_name', track.artist);
    if (track.album) sq.set('album_name', track.album);
    const sr = await httpJson('https://lrclib.net/api/search?' + sq.toString(), userAgent);
    if (sr.status === 429 || sr.status === 503) {
      cooldownUntil = Date.now() + Math.max(5, sr.retryAfter || 15) * 1000;
      return null;
    }
    if (!Array.isArray(sr.body)) return null;
    let best = null, bestScore = 0;
    for (const rec of sr.body.slice(0, 20)) {
      const sc = scoreRecord(rec, track);
      if (sc > bestScore) { bestScore = sc; best = rec; }
    }
    return best ? pickRecord(best) : null;
  }

  // 网易云公开接口兜底：搜索候选 → 打分 ≥45（歌名命中 + 歌手有交集）→ 取 LRC
  async function fetchNetease(track) {
    const hdr = { Referer: 'https://music.163.com/', Origin: 'https://music.163.com' };
    const sq = new URLSearchParams({ s: `${track.title} ${track.artist}`.trim(), type: '1', limit: '8', offset: '0' });
    const sr = await httpJson('https://music.163.com/api/search/get/web?' + sq.toString(), userAgent, hdr);
    const body = sr.body;
    const songs = body && body.code === 200 && body.result && Array.isArray(body.result.songs) ? body.result.songs : null;
    if (!songs || !songs.length) return null;
    let best = null, bestScore = 45;
    for (const s of songs.slice(0, 8)) {
      if (!s || !Number.isFinite(Number(s.id))) continue;
      const sc = scoreNeteaseSong(s, track);
      if (sc > bestScore) { bestScore = sc; best = s; }
    }
    if (!best) return null;
    const lq = new URLSearchParams({ id: String(best.id), lv: '1', kv: '1', tv: '-1' });
    const lr = await httpJson('https://music.163.com/api/song/lyric?' + lq.toString(), userAgent, hdr);
    const raw = lr.body && lr.body.lrc && lr.body.lrc.lyric;
    const text = sanitizeLyrics(typeof raw === 'string' ? raw : '');
    if (!text.trim()) return null;
    const dm = Number(best.duration);
    const duration = Number.isFinite(dm) && dm > 0 && dm <= 86400000 ? Math.round(dm) : 0;
    if (/\[\d{1,3}:\d{1,2}/.test(text)) return { synced: text, plain: '', duration };
    return { synced: '', plain: text, duration };
  }

  async function fetchLyrics(track) {
    let res = null;
    if (Date.now() >= cooldownUntil) {
      try { res = await fetchLrclib(track); } catch { res = null; }
    }
    if (!res) {
      try { res = await fetchNetease(track); } catch { res = null; }
    }
    if (!res) return EMPTY;
    return { synced: toSimplified(res.synced), plain: toSimplified(res.plain), duration: res.duration };
  }

  safeHandle('get-lyrics', (_e, raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY;
    const title = cleanText(raw.title, MAX_TITLE);
    const artist = cleanText(raw.artist, MAX_ARTIST);
    const album = cleanText(raw.album, MAX_ALBUM);
    const durMs = Number(raw.duration);
    const dur = Number.isFinite(durMs) && durMs > 0 && durMs <= 86400000 ? Math.round(durMs / 1000) : 0;
    if (!title || !artist) return EMPTY; // 无标题/歌手无法可靠匹配（如浏览器视频）
    const cfg = getConfig();
    if (cfg && cfg.lyrics === false) return EMPTY; // 用户关闭：不缓存、不联网
    if (smoke) {
      if (!process.env.SMOKE_LYRICS) return EMPTY; // 冒烟默认不联网
      if (process.env.SMOKE_LYRICS_PLAIN) return { synced: '', plain: MOCK_PLAIN, duration: 213000 };
      if (title.includes('第二首')) return { synced: MOCK_SYNCED_2, plain: '', duration: 213000 };
      return { synced: MOCK_SYNCED, plain: '', duration: 213000 };
    }
    const key = [title.toLowerCase(), artist.toLowerCase(), album.toLowerCase(), dur].join('\u001f');
    if (cache.has(key)) {
      const val = cache.get(key);
      cache.delete(key); cache.set(key, val); // LRU：命中后移到队尾
      return val;
    }
    if (inflight.has(key)) return inflight.get(key);
    if (Date.now() < cooldownUntil) return EMPTY;
    const p = fetchLyrics({ title, artist, album, dur })
      .then((res) => remember(key, res))
      .catch(() => EMPTY)
      .finally(() => { inflight.delete(key); });
    inflight.set(key, p);
    return p;
  });

  return { clearCache() { cache.clear(); }, get cacheSize() { return cache.size; } };
}

module.exports = { createLyrics, MOCK_SYNCED, MOCK_PLAIN };
