// 数据层：时钟 / 天气 / 应用列表 / 壁纸加载（与布局无关）
import { lunarDate } from './lunar.js';

// ---------- 时钟 ----------
export function startClock(onTick) {
  const tick = () => {
    const now = new Date();
    const week = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
    onTick({
      hh: String(now.getHours()).padStart(2, '0'),
      mm: String(now.getMinutes()).padStart(2, '0'),
      ss: String(now.getSeconds()).padStart(2, '0'),
      date: `${now.getMonth() + 1}月${now.getDate()}日`,
      week: `周${week}`,
      lunar: lunarDate(now),
      raw: now,
    });
  };
  tick();
  setInterval(tick, 1000);
}

// ---------- 天气 ----------
// Open-Meteo 免费无 key；定位失败时回退到北京
const WMO = {
  0: ['晴', '☀️'], 1: ['多云', '🌤️'], 2: ['阴', '⛅'], 3: ['阴', '☁️'],
  45: ['雾', '🌫️'], 48: ['雾凇', '🌫️'],
  51: ['毛毛雨', '🌦️'], 53: ['毛毛雨', '🌦️'], 55: ['毛毛雨', '🌦️'],
  61: ['小雨', '🌧️'], 63: ['中雨', '🌧️'], 65: ['大雨', '🌧️'],
  71: ['小雪', '🌨️'], 73: ['中雪', '🌨️'], 75: ['大雪', '❄️'],
  80: ['阵雨', '🌦️'], 81: ['阵雨', '🌧️'], 82: ['暴雨', '⛈️'],
  95: ['雷阵雨', '⛈️'], 96: ['雷阵雨', '⛈️'], 99: ['雷阵雨', '⛈️'],
};

export async function fetchWeather() {
  let lat = 39.9, lon = 116.4, city = '北京';
  try {
    const geo = await (await fetch('https://ipapi.co/json/', { signal: AbortSignal.timeout(5000) })).json();
    if (geo.latitude) { lat = geo.latitude; lon = geo.longitude; city = geo.city || city; }
  } catch { /* 回退默认 */ }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`;
  const r = await (await fetch(url, { signal: AbortSignal.timeout(8000) })).json();
  const [desc, icon] = WMO[r.current.weather_code] || ['未知', '🌡️'];
  return {
    city,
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

export async function loadWallpaper(container) {
  const data = await window.desktop.getWallpaperData();
  applyWallpaper(container, data);
  window.desktop.onWallpaperChanged(async () => {
    applyWallpaper(container, await window.desktop.getWallpaperData());
  });
}


// 壁纸平均亮度 → body.wall-light（通透玻璃上的文字自适应）
function sampleLuma(container) {
  const finish = (src) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 32; c.height = 18;
        const g = c.getContext('2d');
        g.drawImage(img, 0, img.naturalHeight * 0.4, img.naturalWidth, img.naturalHeight * 0.6, 0, 0, 32, 18);
        const px = g.getImageData(0, 0, 32, 18).data;
        let sum = 0;
        for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
        const l = sum / (px.length / 4) / 255;
        document.body.classList.toggle('wall-light', l > 0.55);
      } catch (e) { /* 跨域等失败保持暗色默认 */ }
    };
    img.src = src;
  };
  const vid = container.querySelector('video');
  const img = container.querySelector('img');
  const svg = container.querySelector('svg');
  if (vid) vid.addEventListener('loadeddata', () => finish(vid.currentSrc || vid.src), { once: true });
  else if (img) finish(img.src);
  else if (svg) finish('data:image/svg+xml;utf8,' + encodeURIComponent(svg.outerHTML));
}

function applyWallpaper(container, data) {
  container.innerHTML = '';
  if (!data) {
    container.classList.add('wallpaper-default');
    container.innerHTML = DEFAULT_WALLPAPER;
    sampleLuma(container);
    return;
  }
  container.classList.remove('wallpaper-default');
  const url = `data:${data.mime};base64,${data.data}`;
  if (data.isVideo) {
    const v = document.createElement('video');
    v.src = url; v.autoplay = true; v.loop = true; v.muted = true; v.playsInline = true;
    container.appendChild(v);
  } else {
    const img = document.createElement('img');
    img.src = url;
    container.appendChild(img);
  }
  sampleLuma(container);
}