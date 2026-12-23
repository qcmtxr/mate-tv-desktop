'use strict';
// 检查更新（0.2.6）：主进程直查 GitHub Releases API，渲染层不直接联网。
// - 仅由设置面板手动触发，启动时零额外请求，不拖慢冷启动
// - 单请求 8s 超时 / 256KB 上限；失败静默返回 ok:false，不重试风暴
// - 不携带账号、设备标识或安装路径，只有 UA 中的版本号
// - 打开发布页固定指向本仓库 releases/latest，不接受渲染层传入任意 URL
// - SMOKE_TEST 下返回固定 mock，绝不触外网
const https = require('https');
const { shell } = require('electron');

const API = 'https://api.github.com/repos/qcmtxr/mate-tv-desktop/releases/latest';
const RELEASES = 'https://github.com/qcmtxr/mate-tv-desktop/releases/latest';
const TIMEOUT_MS = 8000;
const MAX_RESP_BYTES = 256 * 1024;

function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/i.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function newer(remote, local) {
  const a = parseVersion(remote), b = parseVersion(local);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function httpJson(url, version) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let req;
    try {
      req = https.get(url, {
        headers: { 'User-Agent': 'MateTV-Desktop/' + version, Accept: 'application/vnd.github+json' },
        timeout: TIMEOUT_MS,
      }, (res) => {
        const status = res.statusCode || 0;
        if (status !== 200) { res.resume(); finish({ status, body: null }); return; }
        let size = 0;
        const chunks = [];
        res.on('data', (c) => {
          size += c.length;
          if (size > MAX_RESP_BYTES) { req.destroy(); finish({ status: 413, body: null }); return; }
          chunks.push(c);
        });
        res.on('end', () => {
          try { finish({ status, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
          catch { finish({ status: 0, body: null }); }
        });
        res.on('error', () => finish({ status: 0, body: null }));
      });
      req.on('timeout', () => { try { req.destroy(); } catch { /* 已销毁 */ } finish({ status: 0, body: null }); });
      req.on('error', () => finish({ status: 0, body: null }));
    } catch { finish({ status: 0, body: null }); }
  });
}

function createUpdate({ safeHandle, version, getSmoke }) {
  safeHandle('check-update', async () => {
    if (typeof getSmoke === 'function' && getSmoke()) {
      return { ok: true, available: false, current: version, latest: version, url: RELEASES, mock: true };
    }
    const { status, body } = await httpJson(API, version);
    if (status !== 200 || !body || typeof body !== 'object') {
      return { ok: false, available: false, current: version, latest: '', url: RELEASES };
    }
    const tag = String(body.tag_name || '').trim();
    const latest = parseVersion(tag) ? tag.replace(/^v/i, '') : '';
    const htmlUrl = String(body.html_url || '');
    const safeUrl = /^https:\/\/github\.com\/qcmtxr\/mate-tv-desktop\/releases\//i.test(htmlUrl) ? htmlUrl : RELEASES;
    return {
      ok: true,
      available: !!latest && newer(latest, version),
      current: version,
      latest: latest || version,
      url: safeUrl,
    };
  });
  safeHandle('open-release-page', () => {
    shell.openExternal(RELEASES).catch(() => {});
    return true;
  });
}

module.exports = { createUpdate, parseVersion, newer };
