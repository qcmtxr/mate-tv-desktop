// 数据层：时钟 / 天气 / 应用列表 / 壁纸加载（与布局无关）
import { lunarDate } from './lunar.js';

// ---------- 时钟 ----------
let lunarKey = '', lunarText = '';
export function startClock(onTick) {
  const tick = () => {
    const now = new Date();
    const week = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
    // 农历只在跨日时重算（每秒算一次是纯浪费）
    const key = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
    if (key !== lunarKey) { lunarKey = key; lunarText = lunarDate(now); }
    onTick({
      hh: String(now.getHours()).padStart(2, '0'),
      mm: String(now.getMinutes()).padStart(2, '0'),
      ss: String(now.getSeconds()).padStart(2, '0'),
      date: `${now.getMonth() + 1}月${now.getDate()}日`,
      week: `周${week}`,
      lunar: lunarText,
      raw: now,
    });
  };
  tick();
  setInterval(tick, 1000);
}

// ---------- 天气 ----------
// Open-Meteo 免费无 key。IP 定位按“BigDataCloud（中文、按出口 IP）→ GeoJS → ipapi.is”回退：
// 旧的 ipapi.co 匿名请求会 403，于是每次都落到默认北京；这里改成多源定位，全失败就抛错（保留旧显示），
// 不再悄悄把别处的天气写成北京。
const WMO = {
  0: ['晴', '☀️'], 1: ['多云', '🌤️'], 2: ['阴', '⛅'], 3: ['阴', '☁️'],
  45: ['雾', '🌫️'], 48: ['雾凇', '🌫️'],
  51: ['毛毛雨', '🌦️'], 53: ['毛毛雨', '🌦️'], 55: ['毛毛雨', '🌦️'],
  61: ['小雨', '🌧️'], 63: ['中雨', '🌧️'], 65: ['大雨', '🌧️'],
  71: ['小雪', '🌨️'], 73: ['中雪', '🌨️'], 75: ['大雪', '❄️'],
  80: ['阵雨', '🌦️'], 81: ['阵雨', '🌧️'], 82: ['暴雨', '⛈️'],
  95: ['雷阵雨', '⛈️'], 96: ['雷阵雨', '⛈️'], 99: ['雷阵雨', '⛈️'],
};

const cleanCity = (s) => String(s || '').trim().replace(/\s+/g, ' ')
  .replace(/^中国(?:[·\s,，-]*)/, '')
  .replace(/^(.{2,})市$/, '$1')
  .replace(/^(.{2,})特别行政区$/, '$1');
const validPlace = (lat, lon, city) => {
  lat = Number(lat); lon = Number(lon);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    ? { lat, lon, city: cleanCity(city) } : null;
};
const GEO_SOURCES = [
  { url: 'https://api.bigdatacloud.net/data/reverse-geocode-client?localityLanguage=zh',
    pick: (r) => validPlace(r.latitude, r.longitude, r.city || r.locality || r.principalSubdivision) },
  { url: 'https://get.geojs.io/v1/ip/geo.json',
    pick: (r) => validPlace(r.latitude, r.longitude, r.city || r.region) },
  { url: 'https://api.ipapi.is/',
    pick: (r) => validPlace(r.lat, r.lon, r.city || r.region) },
];
let weatherPlace = null; // 本会话内 IP 归属地只查一次，30 分钟一次的天气刷新不再重复打定位接口

async function locateWeather() {
  for (const src of GEO_SOURCES) {
    try {
      const res = await fetch(src.url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) continue;
      const place = src.pick(await res.json());
      if (place) return place;
    } catch { /* 换下一个定位源 */ }
  }
  throw new Error('weather location unavailable');
}

export async function fetchWeather() {
  if (!weatherPlace) weatherPlace = await locateWeather();
  const { lat, lon, city } = weatherPlace;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`weather http ${res.status}`);
  const r = await res.json();
  if (!r || !r.current || !r.daily) throw new Error('weather bad payload');
  const [desc, icon] = WMO[r.current.weather_code] || ['未知', '🌡️'];
  return {
    city,
    code: r.current.weather_code,
    temp: Math.round(r.current.temperature_2m),
    desc, icon,
    hi: Math.round(r.daily.temperature_2m_max[0]),
    lo: Math.round(r.daily.temperature_2m_min[0]),
  };
}

// ---------- 应用 ----------
// Dock 优先展示这些（匹配开始菜单快捷方式名），其余进应用抽屉
const DOCK_PRIORITY = [
  'Microsoft Edge', 'Google Chrome', '文件资源管理器', '微信', 'WeChat', 'QQ',
  'Visual Studio Code', 'Word', 'Excel', 'PowerPoint', '网易云音乐', 'QQ音乐',
  'Steam', '钉钉', 'DingTalk', '飞书', 'Photoshop', 'OBS Studio',
];

export async function loadApps() {
  const all = (await window.desktop.getApps())
    .filter(a => !/^(卸载|uninstall)/i.test(a.name)); // 排除卸载器
  const dock = [];
  const rest = [];
  for (const name of DOCK_PRIORITY) {
    // 短名优先：避免“卸载微信”“Wordpad”之类抢匹配
    const hits = all
      .filter(a => a.name.toLowerCase().includes(name.toLowerCase()))
      .sort((a, b) => a.name.length - b.name.length);
    if (hits[0] && !dock.includes(hits[0])) dock.push(hits[0]);
  }
  for (const a of all) if (!dock.includes(a)) rest.push(a);
  return { dock: dock.slice(0, 10), rest };
}

export function launch(appPath, name) {
  return window.desktop.launchApp(appPath, name);
}

// ---------- 壁纸 ----------
// 默认壁纸：实机同款「紫调雪山 + 发光月亮」SVG 场景
const DEFAULT_WALLPAPER = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#2b2140"/><stop offset=".45" stop-color="#241b36"/><stop offset="1" stop-color="#151024"/>
</linearGradient>
<radialGradient id="moonGlow"><stop offset="0" stop-color="#fff6e0" stop-opacity=".85"/><stop offset=".4" stop-color="#ffe9c4" stop-opacity=".22"/><stop offset="1" stop-color="#ffe9c4" stop-opacity="0"/></radialGradient>
<linearGradient id="rb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a3b66"/><stop offset="1" stop-color="#2b2244"/></linearGradient>
<linearGradient id="rf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#372c52"/><stop offset="1" stop-color="#1e1834"/></linearGradient>
</defs>
<rect width="1920" height="1080" fill="url(#sky)"/>
<g fill="#fff">
<circle cx="140" cy="120" r="1.6" opacity=".8"/><circle cx="320" cy="260" r="1.2" opacity=".5"/><circle cx="520" cy="90" r="1.4" opacity=".7"/>
<circle cx="700" cy="200" r="1.1" opacity=".45"/><circle cx="880" cy="140" r="1.7" opacity=".8"/><circle cx="1040" cy="300" r="1.2" opacity=".5"/>
<circle cx="1180" cy="80" r="1.4" opacity=".65"/><circle cx="1620" cy="120" r="1.5" opacity=".7"/><circle cx="1780" cy="260" r="1.2" opacity=".5"/>
<circle cx="1860" cy="90" r="1.6" opacity=".75"/><circle cx="240" cy="420" r="1.1" opacity=".4"/><circle cx="620" cy="380" r="1.3" opacity=".5"/>
<circle cx="980" cy="420" r="1.1" opacity=".4"/><circle cx="1500" cy="420" r="1.2" opacity=".45"/><circle cx="1740" cy="480" r="1.1" opacity=".4"/>
<circle cx="60" cy="300" r="1.3" opacity=".6"/><circle cx="420" cy="180" r="1" opacity=".4"/><circle cx="1300" cy="180" r="1.2" opacity=".55"/>
</g>
<circle cx="1420" cy="230" r="270" fill="url(#moonGlow)"/>
<circle cx="1420" cy="230" r="62" fill="#f7e8cd"/>
<circle cx="1400" cy="215" r="12" fill="#c9b699" opacity=".18"/>
<circle cx="1440" cy="250" r="8" fill="#c9b699" opacity=".14"/>
<polygon points="0,730 120,660 260,600 380,668 520,540 640,630 760,660 900,560 1020,640 1100,680 1220,610 1300,580 1420,660 1500,690 1620,630 1700,600 1800,650 1920,680 1920,1080 0,1080" fill="url(#rb)"/>
<g fill="#d8c8e0" opacity=".5">
<polygon points="480,575 520,540 562,577 540,566 520,580 500,566"/>
<polygon points="860,592 900,560 940,594 920,582 900,596 880,582"/>
<polygon points="1262,610 1300,580 1340,612 1320,600 1300,614 1280,600"/>
<polygon points="220,632 260,600 300,634 280,622 260,636 240,622"/>
</g>
<polygon points="0,870 160,810 240,760 360,820 460,850 580,790 700,740 820,810 940,860 1060,820 1180,780 1300,840 1420,880 1540,830 1660,790 1780,830 1920,860 1920,1080 0,1080" fill="url(#rf)"/>
<g fill="#cbb8d8" opacity=".32">
<polygon points="660,775 700,740 742,777 720,765 700,780 680,765"/>
<polygon points="200,795 240,760 282,797 260,785 240,800 220,785"/>
<polygon points="1620,825 1660,790 1702,827 1680,815 1660,830 1640,815"/>
</g>
</svg>`;

// 壁纸缓存：只存 {url, isVideo} 元信息，内容经 matetv-wallpaper:// 流式直读，
// 壁纸层与设置缩略图共用同一 URL，不再有整幅 base64 过手
let wallpaperCache = null;
export const getWallpaperCache = () => wallpaperCache;

export async function loadWallpaper(container) {
  const sync = (data) => {
    wallpaperCache = data;
    applyWallpaper(container, data);
    window.dispatchEvent(new Event('wallpaper-ready')); // 通知设置面板刷新缩略图
  };
  sync(await window.desktop.getWallpaperData());
  window.desktop.onWallpaperChanged(async () => sync(await window.desktop.getWallpaperData()));
  // 最小化到任务栏时暂停动态壁纸，避免后台持续解码/合成占用 CPU/GPU
  document.addEventListener('visibilitychange', () => {
    const vids = document.querySelectorAll('#wallpaper video');
    if (!vids.length) return;
    vids.forEach(v => { if (document.hidden) v.pause(); else v.play().catch(() => {}); });
  });
}


// 壁纸主色 → 环境色：取采样中最饱和的颜色，统一成淡彩（低饱和壁纸保留默认紫调）
function accentOf(r, g, b) {
  const R = r / 255, G = g / 255, B = b / 255;
  const mx = Math.max(R, G, B), mn = Math.min(R, G, B), d = mx - mn;
  if (d < 0.08) return null; // 近似灰阶
  let h = 0;
  if (mx === R) h = ((G - B) / d) % 6;
  else if (mx === G) h = (B - R) / d + 2;
  else h = (R - G) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  // 固定淡彩：饱和 .5 / 亮度 .66，深色壁纸上也能看到环境光
  const s = 0.5, l = 0.66;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let rr = 0, gg = 0, bb = 0;
  if (h < 60) { rr = c; gg = x; }
  else if (h < 120) { rr = x; gg = c; }
  else if (h < 180) { gg = c; bb = x; }
  else if (h < 240) { gg = x; bb = c; }
  else if (h < 300) { rr = x; bb = c; }
  else { rr = c; bb = x; }
  return `rgb(${Math.round((rr + m) * 255)}, ${Math.round((gg + m) * 255)}, ${Math.round((bb + m) * 255)})`;
}

// 天气卡高斯模糊底：静态/默认壁纸直接复制同一壁纸（按舞台坐标裁切），避免 backdrop-filter 的 GPU 局部重绘亮带；
// 视频壁纸无法用 CSS 背景播放，移除标记后由样式回退到 backdrop-filter。
function syncHeroBlur(data) {
  const root = document.documentElement;
  if (data && data.isVideo) {
    document.body.classList.remove('hero-bg-image');
    root.style.removeProperty('--hero-wallpaper-image');
    return;
  }
  const src = data ? data.url : 'data:image/svg+xml;utf8,' + encodeURIComponent(DEFAULT_WALLPAPER);
  document.body.classList.add('hero-bg-image');
  root.style.setProperty('--hero-wallpaper-image', `url("${src}")`);
}

// 壁纸平均亮度 → body.wall-light（通透玻璃上的文字自适应）；同时提取环境主色
function sampleLuma(container) {
  const finish = (source) => {
    const analyze = () => {
      const width = source.videoWidth || source.naturalWidth;
      const height = source.videoHeight || source.naturalHeight;
      if (!width || !height) return;
      try {
        const c = document.createElement('canvas');
        c.width = 32; c.height = 18;
        const g = c.getContext('2d');
        g.drawImage(source, 0, height * 0.4, width, height * 0.6, 0, 0, 32, 18);
        const px = g.getImageData(0, 0, 32, 18).data;
        let sum = 0, br = 0, bg = 0, bb = 0, bestSat = -1;
        for (let i = 0; i < px.length; i += 4) {
          const r = px[i], gr = px[i + 1], b = px[i + 2];
          sum += 0.2126 * r + 0.7152 * gr + 0.0722 * b;
          const sat = Math.max(r, gr, b) - Math.min(r, gr, b);
          if (sat > bestSat) { bestSat = sat; br = r; bg = gr; bb = b; }
        }
        const l = sum / (px.length / 4) / 255;
        document.body.classList.toggle('wall-light', l > 0.55);
        // 顶部区域（左上 45% × 32%）单独采样：亮天空/亮背景也切墨色，避免白字压白玻璃
        try {
          const ct = document.createElement('canvas');
          ct.width = 16; ct.height = 8;
          const gt = ct.getContext('2d');
          gt.drawImage(source, 0, 0, width * 0.45, height * 0.32, 0, 0, 16, 8);
          const tp = gt.getImageData(0, 0, 16, 8).data;
          let ts = 0;
          for (let j = 0; j < tp.length; j += 4) ts += 0.2126 * tp[j] + 0.7152 * tp[j + 1] + 0.0722 * tp[j + 2];
          document.body.classList.toggle('wall-top-light', ts / (tp.length / 4) / 255 > 0.46);
        } catch (e2) {
          document.body.classList.toggle('wall-top-light', l > 0.55);
        }
        document.documentElement.style.setProperty('--wall-accent', accentOf(br, bg, bb) || 'rgb(150, 132, 196)');
      } catch (e) { /* 跨域等失败保持暗色默认 */ }
    };
    // 视频帧必须由 <video> 直接取样；把 mp4/webm URL 交给 Image 永远不会触发 onload。
    if (source.tagName === 'VIDEO') {
      if (source.readyState >= 2) analyze();
      else source.addEventListener('loadeddata', analyze, { once: true });
    } else if (source.complete && source.naturalWidth) analyze();
    else source.addEventListener('load', analyze, { once: true });
  };
  const vid = container.matches?.('video') ? container : container.querySelector('video');
  const img = container.matches?.('img') ? container : container.querySelector('img');
  const svg = container.matches?.('svg') ? container : container.querySelector('svg');
  if (vid || img) finish(vid || img);
  else if (svg) {
    const image = new Image();
    finish(image);
    image.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg.outerHTML);
  }
}

function applyWallpaper(container, data) {
  syncHeroBlur(data);
  // 交叉淡入：旧壁纸先留在底层，新壁纸淡入完成后再移除，避免换壁纸闪黑
  for (const old of [...container.children]) setTimeout(() => old.remove(), 900);
  container.classList.toggle('wallpaper-default', !data);
  let node = null;
  if (!data) {
    const box = document.createElement('div');
    box.innerHTML = DEFAULT_WALLPAPER;
    node = box.firstElementChild;
  } else {
    // matetv-wallpaper:// 协议流式加载：不经 IPC base64（视频可能上百 MB）
    // crossOrigin=anonymous：协议响应带 ACAO:*，sampleLuma 画布取样不被污染
    if (data.isVideo) {
      node = document.createElement('video');
      node.crossOrigin = 'anonymous';
      node.src = data.url; node.autoplay = true; node.loop = true; node.muted = true; node.playsInline = true;
    } else {
      node = document.createElement('img');
      node.crossOrigin = 'anonymous';
      node.src = data.url;
    }
  }
  if (!node) return;
  container.appendChild(node);
  sampleLuma(node);
}
