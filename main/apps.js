'use strict';
// 应用扫描与图标模块：开始菜单 .lnk + 注册表卸载表补漏、LNK 解析、koffi 直调 Win32 提取图标、iconMap 与缓存。
// 图标协议（matetv-icon://）与 launch-app 参数校验仍由 main.js 组合根负责；这里只提供文件定位与 pngEncode。
const fs = require('fs');
const path = require('path');
const koffi = require('koffi');

function createApps({ app, getWindow, getSmoke, safeHandle, iconScheme }) {
  // 扫描开始菜单快捷方式
  // 启动时主进程（图标提取）与渲染进程（应用列表）各要一次：结果缓存 5 分钟，避免重复遍历
  let appScan = { at: 0, list: null };
  // 系统应用白名单：设置 / 资源管理器 / 计算器 / 任务管理器等不属于开始菜单 Programs 下的 .lnk
  // （UWP 或系统自带工具），全量扫描拿不到，这里直接补进列表：
  // - 文件路径项与快捷方式同走图标提取、launch-app 校验与启动链路；
  // - ms-settings: 这类 URI 由 launch-app 的协议白名单放行，icon 字段指定图标源 exe。
  // 画图 / 终端在 Win11 是应用执行别名（%LOCALAPPDATA%\Microsoft\WindowsApps），故多根查找。
  const sysRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const exeRoots = [
    path.join(sysRoot, 'System32'),
    sysRoot,
    path.join(sysRoot, 'ImmersiveControlPanel'),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps') : '',
  ].filter(Boolean);
  const findExe = (name) => {
    for (const root of exeRoots) {
      const p = path.join(root, name);
      // 应用执行别名（WindowsApps\wt.exe 等）是 0 字节 reparse point：existsSync/stat 会 EACCES 返回 false，
      // 只有 lstat 能确认条目存在；后续图标提取与启动交给 shell/打开链路
      try { fs.lstatSync(p); return p; } catch { /* 不存在或无权限目录跳过 */ }
    }
    return null;
  };
  function systemApps() {
    const out = [];
    const add = (name, p, icon) => { if (p) out.push(icon ? { name, path: p, icon } : { name, path: p }); };
    add('文件资源管理器', findExe('explorer.exe'));
    const settingsIcon = findExe('SystemSettings.exe');
    if (settingsIcon) add('设置', 'ms-settings:', settingsIcon);
    add('计算器', findExe('calc.exe'));
    add('记事本', findExe('notepad.exe'));
    add('画图', findExe('mspaint.exe'));
    add('终端', findExe('wt.exe'));
    add('命令提示符', findExe('cmd.exe'));
    add('任务管理器', findExe('taskmgr.exe'));
    add('控制面板', findExe('control.exe'));
    return out;
  }
  // 开始菜单 Programs 混着卸载器 / 帮助文档 / 官网链接 / 安装目录等非应用 .lnk：
  // 判断顺序以「解析出的目标」为准，只有目标不可判定（IDList-only / 缺失）时才退到名称与数据块规则，
  // 避免"BCUninstaller"这类真应用名、或内嵌官网 URL 元数据把正常应用误杀。
  // 卸载 / 安装词条要求两侧非字母数字，避免误杀 BCUninstaller 这类名称里含 uninstaller 的真应用
  const JUNK_NAME = /卸载|(?<![a-z0-9])(?:uninstall|uninstaller|install|installer|installation)(?![a-z0-9])|帮助|官网|官方网站|手册|指南|使用说明|read ?me|release notes|getting started|quick ?start|user (?:manual|guide)|manuals?\b|installation guide|online help|help\b|documentation|module docs|language preferences|语言首选项|激活指导|^(?:activate|deactivate)\b|trial|试用|进入安装目录|最新版本|what'?s new|administrative tools|update service|licen[cs]e manager|bug report tool|platformexperienceshelper/i;
  const NON_APP_EXTS = new Set(['.chm', '.pdf', '.html', '.htm', '.txt', '.rtf', '.doc', '.docx', '.hlp', '.url']);
  const RUNNABLE_EXTS = new Set(['.exe', '.com', '.bat', '.cmd', '.msc', '.cpl', '.scr', '.lnk', '.appref-ms', '.ps1', '.vbs', '.js']);
  const UNINSTALL_TARGET = /(?:^|[\\/])(?:unins\d*|uninstall|uninstaller)(?:\.exe)?$/i;
  const URL_RE = /(?:https?:\/\/|steam:\/\/|ftp:\/\/)/i;
  function resolveLnkTarget(p) {
    const info = lnkInfo(p);
    if (!info || !info.target) return '';
    return info.target;
  }
  function isJunkShortcut(name, p) {
    let tgt = resolveLnkTarget(p);
    if (!tgt) { // IDList-only 快捷方式：用 shell 解析原始 PIDL
      const info = lnkInfo(p);
      if (info && info.pidl && info.pidl.length > 6) {
        const out = Buffer.alloc(2084);
        try { if (SHGetPathFromIDListW(info.pidl, out)) tgt = readW(out) || ''; } catch { /* 解析失败按名称兜底 */ }
      }
    }
    if (JUNK_NAME.test(name)) return true;
    let runnable = false;
    if (tgt) {
      const ext = path.extname(tgt).toLowerCase();
      // Windows 盘符路径不算协议；http(s)://、steam:// 等是网页/平台链接
      if (/^[a-z][a-z0-9+.-]+:/i.test(tgt) && !/^[a-z]:[\\/]/i.test(tgt)) return true;
      if (NON_APP_EXTS.has(ext)) return true;
      try {
        const st = fs.statSync(tgt);
        if (st.isDirectory()) return true;
        if (st.isFile() && RUNNABLE_EXTS.has(ext)) {
          if (UNINSTALL_TARGET.test(tgt)) return true; // 名称本地化但目标就是卸载器
          runnable = true;
        }
      } catch { /* 目标不存在/无权限：继续按数据块兜底 */ }
    }
    // 只有目标不是已确认的可执行文件时，才用 .lnk 数据块里的 URL 判网页书签；
    // 真应用的元数据里常带官网/帮助 URL，不能因此误杀
    if (!runnable) {
      try {
        const b = fs.readFileSync(p);
        if (URL_RE.test(b.toString('utf16le')) || URL_RE.test(b.toString('latin1'))) return true;
      } catch { /* 读失败留给后续图标/启动环节报错 */ }
    }
    return false;
  }
  // 注册表的「添加 / 删除程序」是第二个应用来源：许多绿色版 / 开发工具 / 游戏只写卸载表，
  // 不在开始菜单建快捷方式。与 .lnk 过滤同样坚持「目标优先」：先确认 DisplayIcon 指向真实
  // 可启动的文件，再用 REG_JUNK_HARD 排除驱动、运行库、补丁这类明确非应用的类别。
  // uninstall/installer/help/patch/manual/library 等词可能是真应用名的一部分或全部
  // （BCUninstaller、HelpNDoc、Patch My PC），不再按名称硬杀；真正的卸载器 / 安装器目标由
  // REG_BAD_EXE 拦截，没有可执行图标的条目在目标解析阶段直接跳过。
  const REG_JUNK_HARD = new RegExp([
    '驱动', 'driver package', 'redistributable',
    '(?<![a-z0-9])runtime(?![a-z0-9])',
    '\\.net\\b',
    '(?<![a-z0-9])sdk(?![a-z0-9])',
    'kb\\d{5,}', 'service pack', 'hotfix', 'prerequisite',
    'setup support', 'support files', 'native client', 'odbc driver',
    'update service', 'licen[cs]e manager', 'installation center',
    '升级', '补丁', '运行库', '组件',
    'visual c\\+\\+', 'visual basic for applications', 'teigha',
    'add to path', 'bootstrap', '语言包', 'language pack',
    '\\bcrt\\b', 'directx', 'anticheat', 'security update',
    '^microsoft office\\b', '\\.msms\\b',
  ].join('|'), 'i');
  // setup 允许带任意前后缀（如 OneDriveSetup.exe、sdksetup.exe）：卸载表里的这类图标
  // 往往是在线安装 / 自更新引导程序而非主程序入口
  const REG_BAD_EXE = /(?:^|[\\/])(?:unins[\w-]*|uninstall[\w-]*|[\w-]*setup[\w-]*|msiexec|dpinst|installer|instmsi[\w-]*|officeclicktorun)\.exe$/i;
  const REG_BAD_PATH = /[\\/](?:package cache|windows[\\/]installer)[\\/]/i;
  // DisplayIcon 是图标资源位置，不一定是启动命令：只有可执行文件才能作为点击启动目标
  const REG_LAUNCH_EXTS = new Set(['.exe', '.com', '.bat', '.cmd', '.msc', '.scr']);
  function registryApps() {
    const roots = [
      [0x80000002, 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall'],
      [0x80000002, 'SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'],
      [0x80000001, 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall'],
    ];
    const out = [];
    const regStr = (root, sub, value) => {
      try {
        const buf = Buffer.alloc(2084);
        const n = Buffer.alloc(4); n.writeUInt32LE(2084);
        // flags=6：RRF_RT_REG_SZ(2) | RRF_RT_REG_EXPAND_SZ(4)，兼容可展开字符串值
        if (RegGetValueW(root, sub, value, 6, null, buf, n) !== 0) return '';
        return readW(buf) || '';
      } catch { return ''; }
    };
    // 解析 DisplayIcon 为可启动目标：去掉首尾引号与 ",索引"（索引允许负数），展开 %VAR%。
    // .ico 本身不能启动：仅当同名 .exe 真实存在时以该 exe 为启动路径、原 ico 为图标源；
    // .dll 等非可执行资源（如图标资源 dll）返回 null，图标来源不等于应用入口。
    const resolveRegTarget = (raw) => {
      let icon = (raw || '').trim().replace(/^"|"$/g, '');
      if (!icon) return null;
      const ci = icon.lastIndexOf(',');
      if (ci > 0 && /^-?\d+$/.test(icon.slice(ci + 1).trim())) {
        icon = icon.slice(0, ci).replace(/^"|"$/g, '').trim();
      }
      icon = expandIconPath(icon) || icon;
      if (!/^[a-z]:[\\/]/i.test(icon)) return null;
      const ext = path.extname(icon).toLowerCase();
      let exe = icon, iconSrc = null;
      if (ext === '.ico') { exe = icon.slice(0, -4) + '.exe'; iconSrc = icon; }
      else if (!REG_LAUNCH_EXTS.has(ext)) return null;
      if (REG_BAD_EXE.test(exe) || REG_BAD_PATH.test(exe)) return null;
      try { if (!fs.statSync(exe).isFile()) return null; } catch { return null; }
      return { path: exe, icon: iconSrc };
    };
    for (const [root, base] of roots) {
      let h = Buffer.alloc(8);
      if (RegOpenKeyExW(root, base, 0, 0x20019, h) !== 0) continue;
      const handle = h.readBigUInt64LE ? Number(h.readBigUInt64LE(0)) : h.readUInt32LE(0);
      try {
        const nameBuf = Buffer.alloc(512);
        for (let i = 0; i < 600; i++) {
          const len = Buffer.alloc(4); len.writeUInt32LE(256);
          if (RegEnumKeyExW(handle, i, nameBuf, len, null, null, null, null) !== 0) break;
          const key = nameBuf.toString('utf16le', 0, len.readUInt32LE(0) * 2);
          if (!key) continue;
          const sub = base + '\\' + key;
          const display = regStr(root, sub, 'DisplayName').trim();
          if (!display || display.length > 60) continue;
          const target = resolveRegTarget(regStr(root, sub, 'DisplayIcon'));
          if (!target) continue;
          if (REG_JUNK_HARD.test(display)) continue;
          // 展示名去掉尾部带点版本 / 架构后缀（"BCUninstaller 6.3.0.0" → "BCUninstaller"）；
          // fullName 保留原始名称供去重，避免并排多版本被归一化合并
          const name = display.replace(/\s+\d+(?:\.\d+)+.*$/, '').trim() || display;
          out.push(target.icon
            ? { name, fullName: display, path: target.path, icon: target.icon }
            : { name, fullName: display, path: target.path });
        }
      } finally { try { RegCloseKey(handle); } catch { /* ignore */ } }
    }
    return out;
  }
  // 归一化只做大小写与分隔符收敛，必须保留数字：版本号是不同安装实例的身份信息，
  // 删掉全部数字会把 "Visual Studio 2019/2022"、"Python 3.11/3.12"、"uVision4/5" 误判为重复
  const normName = (s) => s.toLowerCase().replace(/[\s._\-—·()（）]/g, '');
  // 仅用于注册表条目与开始菜单 / 系统应用的跨来源匹配：剥掉尾部括号架构与带可选 v 前缀的
  // 点分版本（"WizTree v4.25"→"WizTree"、"Python 3.11.9 (64-bit)"→"Python"）。
  // 不能用于注册表条目之间的互相判重，否则并排多版本会再次被合并。
  const baseAppName = (s) => String(s)
    .replace(/\s*[(（][^)）]*[)）]\s*$/g, '')
    .replace(/[\s._-]+v?\d+(?:\.\d+)+(?:[\s._-].*)?$/i, '')
    .replace(/[\s._-]+v\d+$/i, '')
    .trim();
  // Windows 在中文系统上也会附带英文版系统工具快捷方式，与 systemApps() 的中文项重复
  const SYS_ALIASES = new Set(['fileexplorer', 'explorer', 'settings', 'calculator', 'notepad', 'paint', 'mspaint', 'terminal', 'commandprompt', 'taskmanager', 'controlpanel']);
  function scanApps() {
    if (appScan.list && Date.now() - appScan.at < 5 * 60 * 1000) return appScan.list;
    // TTL 过期后返回常驻旧列表并后台刷新：避免点图标时同步扫描 247 个 .lnk + 287 个注册表项阻塞主进程
    if (appScan.list) {
      if (!appScan.refreshing) {
        appScan.refreshing = true;
        setImmediate(() => {
          try { doScanApps(); } finally { appScan.refreshing = false; }
        });
      }
      return appScan.list;
    }
    return doScanApps();
  }
  function doScanApps() {
    const roots = [
      path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    ];
    const apps = [];
    const walk = (dir, depth) => {
      if (depth > 3) return;
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full, depth + 1);
        else if (e.name.toLowerCase().endsWith('.lnk')) {
          // 去掉重复后缀（如 "Keil uVision5.LNK.lnk"）与浏览器/安装器生成的 " (1)" 副本编号
          const name = e.name.replace(/(\.lnk)+$/i, '').replace(/\s*\(\d+\)$/, '');
          apps.push({ name, path: full });
        }
      }
    };
    roots.forEach(r => walk(r, 0));
    // 系统应用优先占位：放在列表最前，抽屉里打开就能看到，不用滚过几百个开始菜单项或靠搜索
    const sysList = systemApps();
    const seen = new Set(), seenNorm = new Set(), seenExe = new Set();
    for (const s of sysList) {
      seen.add(s.name.toLowerCase()); seenNorm.add(normName(s.name));
      seenExe.add(s.path.toLowerCase());
    }
    const list = apps.filter(a => {
      if (!a.name || isJunkShortcut(a.name, a.path)) return false;
      const k = a.name.toLowerCase(), nk = normName(a.name);
      if (seen.has(k) || seenNorm.has(nk) || SYS_ALIASES.has(nk)) return false;
      const t = resolveLnkTarget(a.path);
      // 多个快捷方式可共用同一个 exe（cmd.exe / powershell.exe 带不同参数），
      // 不能按目标 exe 去重；系统英文别名已由 SYS_ALIASES 处理，注册表补充才用 seenExe 去重
      if (t) seenExe.add(t.toLowerCase());
      seen.add(k); seenNorm.add(nk);
      return true;
    });
    // 注册表补充：完整名称（含版本数字）作为注册表条目之间的去重身份，避免并排多版本
    // 互相合并；去版本的 baseAppName 只与「扫描开始菜单后固化的」menuNames/menuNorm 做
    // 跨来源版本容忍匹配，不参与注册表条目之间的判重。同目标 exe 仍直接判重。
    const menuNames = new Set(seen), menuNorm = new Set(seenNorm);
    for (const r of registryApps()) {
      const fullDisplay = r.fullName || r.name;
      const fullK = fullDisplay.toLowerCase();
      const nkFull = normName(fullDisplay);
      const baseDisplay = baseAppName(fullDisplay);
      const nkBase = normName(baseDisplay);
      const pk = r.path.toLowerCase();
      if (seen.has(fullK) || seenNorm.has(nkFull) || seenExe.has(pk)) continue;
      if (menuNames.has(baseDisplay.toLowerCase()) || menuNorm.has(nkBase)) continue;
      seen.add(fullK); seenNorm.add(nkFull); seenExe.add(pk);
      list.push(r);
    }
    const merged = [...sysList, ...list];
    appScan = { at: Date.now(), list: merged };
    return merged;
  }
  safeHandle('get-apps', () => scanApps());
  // 图标提取可能几秒才完成：get-icons 等到提取结束再返回，渲染层因此不必依赖一次性的 icons-ready 广播
  safeHandle('get-icons', async () => { await iconReady; return iconMap; });

  // ---------- 应用图标：koffi 直调 Win32，全程零子进程 ----------
  // PrivateExtractIconsW 直接取 256px jumbo 帧（拿不到退 48/32px），.lnk 目标用内置解析器解出；
  // 解不出的再经 SHGetFileInfoW 让 shell 解析关联图标（.chm/.url/IDList→imageres 等），最后 shell 直取小尺寸兑底。
  // HICON→GetDIBits→RGBA→PNG（zlib 手写编码）。缓存目录 icon-cache-v<算法版本>，文件名 md5(版本|路径)，改算法升版本即整体失效。
  let iconMap = {}; // 路径→matetv-icon:// URL 映射（图标本体不再经 IPC base64 传输）
  let iconReadyResolve = null;
  const iconReady = new Promise((r) => { iconReadyResolve = r; }); // extractIcons 收尾时 resolve（含失败路径）
  let iconCache = null; // { dir, idOf, allowed } — extractIcons 登记，matetv-icon 协议按需供图

  const user32 = koffi.load('user32.dll');
  const gdi32 = koffi.load('gdi32.dll');
  const PrivateExtractIconsW = user32.func('int __stdcall PrivateExtractIconsW(const wchar_t *szFileName, int nIconIndex, int cxIcon, int cyIcon, void *phicon, void *piconid, uint32_t nIcons, uint32_t flags)');
  const DestroyIcon = user32.func('bool __stdcall DestroyIcon(void *hIcon)');
  const GetIconInfo = user32.func('bool __stdcall GetIconInfo(void *hIcon, void *piconinfo)');
  const GetDCw = user32.func('void *__stdcall GetDC(void *hWnd)');
  const ReleaseDCw = user32.func('int __stdcall ReleaseDC(void *hWnd, void *hDC)');
  const GetDIBits = gdi32.func('int __stdcall GetDIBits(void *hDC, void *hbm, uint32_t start, uint32_t lines, void *bits, void *bmi, uint32_t usage)');
  const DeleteObject = gdi32.func('bool __stdcall DeleteObject(void *obj)');
  const shell32 = koffi.load('shell32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const SHGetFileInfoW = shell32.func('uintptr_t __stdcall SHGetFileInfoW(const wchar_t *pszPath, uint32_t dwFileAttributes, void *psfi, uint32_t cbFileInfo, uint32_t uFlags)');
  const SHGetPathFromIDListW = shell32.func('bool __stdcall SHGetPathFromIDListW(void *pidl, void *pszPath)');
  const SHGetFolderPathW = shell32.func('long __stdcall SHGetFolderPathW(void *hwnd, int csidl, void *hToken, uint32_t dwFlags, void *pszPath)');
  const ExpandEnvironmentStringsW = kernel32.func('uint32_t __stdcall ExpandEnvironmentStringsW(const wchar_t *lpSrc, void *lpDst, uint32_t nSize)');
  const advapi32 = koffi.load('advapi32.dll');
  const RegGetValueW = advapi32.func('long __stdcall RegGetValueW(uintptr_t hkey, const wchar_t *lpSubKey, const wchar_t *lpValue, uint32_t dwFlags, void *pdwType, void *pvData, void *pcbData)');
  const RegOpenKeyExW = advapi32.func('long __stdcall RegOpenKeyExW(uintptr_t hkey, const wchar_t *lpSubKey, uint32_t ulOptions, uint32_t samDesired, void *phkResult)');
  const RegEnumKeyExW = advapi32.func('long __stdcall RegEnumKeyExW(uintptr_t hkey, uint32_t dwIndex, void *lpName, void *lpcchName, void *lpReserved, void *lpClass, void *lpcchClass, void *lpftLastWriteTime)');
  const RegCloseKey = advapi32.func('long __stdcall RegCloseKey(uintptr_t hkey)');
  const MultiByteToWideChar = kernel32.func('int __stdcall MultiByteToWideChar(uint32_t CodePage, uint32_t dwFlags, void *lpMultiByteStr, int cbMultiByte, void *lpWideCharStr, int cchWideChar)');
  koffi.struct('ICONINFO', { fIcon: 'int32', xHotspot: 'uint32', yHotspot: 'uint32', hbmMask: 'void *', hbmColor: 'void *' });
  koffi.struct('SHFILEINFOW', { hIcon: 'void *', iIcon: 'int32', dwAttributes: 'uint32', szDisplayName: 'uint16[260]', szTypeName: 'uint16[80]' });
  koffi.struct('BMIH', { biSize: 'uint32', biWidth: 'int32', biHeight: 'int32', biPlanes: 'uint16', biBitCount: 'uint16', biCompression: 'uint32', biSizeImage: 'uint32', biXPelsPerMeter: 'int32', biYPelsPerMeter: 'int32', biClrUsed: 'uint32', biClrImportant: 'uint32' });

  // ANSI 字节 → 系统代码页字符串（中文系统为 CP936/GBK）；API 失败退 latin1
  function ansiToString(buf) {
    if (!buf || !buf.length) return '';
    try {
      const out = Buffer.alloc(buf.length * 2 + 2);
      const n = MultiByteToWideChar(0, 0, buf, buf.length, out, buf.length + 1);
      if (n > 0) return out.toString('utf16le', 0, n * 2).replace(/\u0000+$/, '');
    } catch { /* API 失败走 latin1 */ }
    return buf.toString('latin1');
  }

  // .lnk 解析：LinkInfo 本地目标路径（liFlags 的 IsUnicode 决定编码）+ 内嵌 IconLocation
  // （StringData 的 ICON_LOCATION，声明式纯净图标资源，无快捷方式小箭头）+ LinkTargetIDList
  // 原始 PIDL（IDList-only 快捷方式兜底用）。StringData 字符数有规范（cc 含结尾 null）与老
  // 安装器（cc 不含 null 且不写结束符）两种写法，按「cc-1 位置是否为 u16 0」自适应区分。
  const lnkInfoMemo = new Map();
  function lnkInfo(p) {
    if (lnkInfoMemo.has(p)) return lnkInfoMemo.get(p);
    const info = parseLnkInfo(p);
    lnkInfoMemo.set(p, info);
    return info;
  }
  function parseLnkInfo(p) {
    try {
      const b = fs.readFileSync(p);
      if (b.length < 0x4c || b.readUInt32LE(0) !== 0x4c) return null;
      const flags = b.readUInt32LE(0x14);
      const uni = !!(flags & 0x80);
      const r = { target: null, iconPath: null, iconIndex: 0, pidl: null };
      let off = 0x4c;
      if (flags & 0x1) { // LinkTargetIDList
        const n = b.readUInt16LE(off);
        r.pidl = Buffer.from(b.slice(off + 2, Math.min(off + 2 + n, b.length)));
        off += 2 + n;
      }
      if (flags & 0x2) { // LinkInfo：取本地目标路径，然后整块跳过
        try {
          const liFlags = b.readUInt32LE(off + 8);
          if (liFlags & 0x1) {
            const lbp = off + b.readUInt32LE(off + 16);
            let e = lbp, s;
            if (liFlags & 0x80) { while (e + 1 < b.length && b.readUInt16LE(e) !== 0) e += 2; s = b.toString('utf16le', lbp, e); }
            else { while (e < b.length && b[e] !== 0) e++; s = ansiToString(b.slice(lbp, e)); }
            if (s) r.target = s;
          }
        } catch { /* 目标解不出不致命，继续 IconLocation */ }
        off += b.readUInt32LE(off); // LinkInfoSize：整块跳过（包括网络路径分支）
      }
      const str = () => { // StringData 条目：规范 cc 含结尾 null；老写法 cc 不含 null 且无结束符
        const cc = b.readUInt16LE(off);
        if (cc === 0) { off += 2; return ''; }
        const body = off + 2;
        if (uni) {
          const hasNull = body + cc * 2 <= b.length && b.readUInt16LE(body + (cc - 1) * 2) === 0;
          const end = hasNull ? body + (cc - 1) * 2 : body + cc * 2;
          off = body + cc * 2;
          return b.toString('utf16le', body, end);
        }
        off = body + cc;
        return ansiToString(b.slice(body, body + cc));
      };
      if (flags & 0x4) str();   // NAME_STRING
      if (flags & 0x8) str();   // RELATIVE_PATH
      if (flags & 0x10) str();  // WORKING_DIR
      if (flags & 0x20) str();  // COMMAND_LINE_ARGUMENTS
      if (flags & 0x40) {       // ICON_LOCATION："路径[,索引]"；路径本身可能含逗号，整体存在优先
        const il = str();
        if (il) {
          const ci = il.lastIndexOf(',');
          const tail = ci > 0 ? il.slice(ci + 1) : '';
          const head = ci > 0 ? il.slice(0, ci) : il;
          if (ci > 0 && !fs.existsSync(head) && /^\d{1,3}$/.test(tail.trim())) { r.iconIndex = parseInt(tail.trim(), 10); r.iconPath = head; }
          else r.iconPath = il; // 整体当路径：含逗号的真实路径，或索引段由上层展开时再判
        }
      }
      return r;
    } catch { return null; }
  }
  // RGBA（自上而下）→ PNG：项目零依赖，zlib deflate + 手写 CRC/块
  const CRC_TABLE = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
    return t;
  })();
  function crc32(buf) {
    let c = -1;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  }
  function pngEncode(w, h, rgba) {
    const zlib = require('zlib');
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = 6; // 8bit RGBA
    const chunk = (type, data) => {
      const t = Buffer.from(type, 'latin1');
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
      return Buffer.concat([len, t, data, crc]);
    };
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0)),
    ]);
  }

  // HICON → PNG Buffer（返回前销毁 HICON）；失败返回 null。GetIconInfo→GetDIBits(32bpp 自上而下)→RGBA→PNG
  function hiconToPng(hicon) {
    try {
      const iiBuf = Buffer.alloc(koffi.sizeof('ICONINFO'));
      if (!GetIconInfo(hicon, iiBuf)) return null;
      const ii = koffi.decode(iiBuf, 'ICONINFO');
      if (!ii.hbmColor || !Number(ii.hbmColor)) { if (ii.hbmMask && Number(ii.hbmMask)) DeleteObject(ii.hbmMask); return null; }
      const hdc = GetDCw(null);
      let png = null;
      try {
        const bmi = Buffer.alloc(64); // BITMAPINFOHEADER + 余量
        bmi.writeUInt32LE(40, 0);
        GetDIBits(hdc, ii.hbmColor, 0, 0, null, bmi, 0); // bits=null：回填真实宽高/位深
        const w = bmi.readInt32LE(4), h = Math.abs(bmi.readInt32LE(8));
        if (w > 0 && h > 0 && w * h <= 4096 * 4096) {
          bmi.writeUInt32LE(40, 0);
          bmi.writeInt32LE(-h, 8);   // 负高度 = 自上而下，免行翻转
          bmi.writeUInt16LE(32, 14); // 请求 32bpp 输出
          bmi.writeUInt32LE(0, 16);  // BI_RGB
          const pix = Buffer.alloc(w * h * 4);
          if (GetDIBits(hdc, ii.hbmColor, 0, h, pix, bmi, 0) === h) {
            let alpha = false;
            for (let i = 0; i < pix.length; i += 4) {
              const b = pix[i]; pix[i] = pix[i + 2]; pix[i + 2] = b; // BGRA→RGBA
              if (pix[i + 3] !== 0) alpha = true;
            }
            if (!alpha) for (let i = 3; i < pix.length; i += 4) pix[i] = 255; // 无 alpha 通道按不透明处理
            png = pngEncode(w, h, pix);
          }
        }
      } finally {
        ReleaseDCw(null, hdc);
        try { DeleteObject(ii.hbmColor); } catch { /* 已失效 */ }
        if (ii.hbmMask) { try { DeleteObject(ii.hbmMask); } catch { /* 已失效 */ } }
      }
      return png;
    } finally { DestroyIcon(hicon); }
  }

  // 资源文件第 index 帧（负数=资源 ID）→ PNG；96/48/32 逐级降级（渲染层最大 62px，96px 覆盖高 DPI）
  function iconPngFor(file, index = 0) {
    for (const size of [96, 48, 32]) {
      const phBuf = Buffer.alloc(8), pidBuf = Buffer.alloc(4);
      const hicon = PrivateExtractIconsW(file, index, size, size, phBuf, pidBuf, 1, 0) > 0 ? koffi.decode(phBuf, 0, 'void *') : null;
      if (!hicon || !Number(hicon)) continue;
      const png = hiconToPng(hicon);
      if (png) return png;
    }
    return null;
  }

  // shell 图标解析兑底：SHGetFileInfoW 能解 .lnk/.url 的关联图标（.chm 帮助、IDList-only、
  // imageres 引用等 PrivateExtractIconsW 直抽不到的），先把 shell 实际显示的图标资源定位出来再按帧抽
  const SHGFI_ICON = 0x100, SHGFI_SMALLICON = 0x1, SHGFI_ICONLOCATION = 0x1000;
  const wstrOf = (chars) => { let s = ''; for (const c of chars) { if (!c) break; s += String.fromCharCode(c); } return s; };
  const readW = (buf) => { let s = ''; for (let i = 0; i + 1 < buf.length; i += 2) { const c = buf.readUInt16LE(i); if (!c) break; s += String.fromCharCode(c); } return s; };
  // 文档扩展名 → 关联图标（HKCR\.ext 默认类 → DefaultIcon，形如 "路径,索引"）
  const DOC_EXTS = ['.pdf', '.chm', '.html', '.htm', '.txt', '.mht', '.rtf', '.msi'];
  function docIconLocation(ext) {
    try {
      const cls = Buffer.alloc(520);
      const n1 = Buffer.alloc(4); n1.writeUInt32LE(520);
      if (RegGetValueW(0x80000000, ext, '', 6, null, cls, n1) !== 0) return null;
      const klass = readW(cls);
      if (!klass) return null;
      const val = Buffer.alloc(2084);
      const n2 = Buffer.alloc(4); n2.writeUInt32LE(2084);
      if (RegGetValueW(0x80000000, klass + '\\DefaultIcon', '', 6, null, val, n2) !== 0) return null;
      return readW(val) || null;
    } catch { return null; }
  }
  // 展开 %env%；进程环境缺常见 shell 目录变量（如 ProgramFiles(x86)）时用 SHGetFolderPathW 兜底；
  // 仍解不开返回 null（该候选不可用）
  function expandIconPath(p) {
    if (!p.includes('%')) return p;
    try {
      const out = Buffer.alloc(2084);
      if (ExpandEnvironmentStringsW(p, out, 1042) > 0) { const s = readW(out); if (s) p = s; }
      if (p.includes('%')) {
        const folders = { '%programfiles(x86)%': 42, '%programfiles%': 38, '%systemroot%': 36, '%windir%': 36, '%system%': 37 };
        for (const [name, csidl] of Object.entries(folders)) {
          if (!p.toLowerCase().includes(name)) continue;
          const buf = Buffer.alloc(520);
          if (SHGetFolderPathW(null, csidl, null, 0, buf) === 0) {
            const dir = readW(buf);
            if (dir) p = p.replace(new RegExp(name.replace(/[()]/g, '\\$&'), 'gi'), dir);
          }
        }
      }
      if (p.includes('%')) return null;
      return p;
    } catch { return null; }
  }
  function shellIconLocation(p) { // → { path, index } | null
    try {
      const sfi = Buffer.alloc(koffi.sizeof('SHFILEINFOW'));
      if (!SHGetFileInfoW(p, 0, sfi, sfi.length, SHGFI_ICONLOCATION)) return null;
      const o = koffi.decode(sfi, 'SHFILEINFOW');
      let p2 = wstrOf(o.szDisplayName);
      if (!p2) return null;
      if (p2.includes('%')) { // IconLocation 可能带未展开的环境变量
        const out = Buffer.alloc(2084);
        if (ExpandEnvironmentStringsW(p2, out, 1042) > 0) { const s = readW(out); if (s) p2 = s; }
      }
      return { path: p2, index: o.iIcon };
    } catch { return null; }
  }
  function shellIconPng(p, small) { // shell 直取系统尺寸图标（32/16px），最后兑底
    try {
      const sfi = Buffer.alloc(koffi.sizeof('SHFILEINFOW'));
      if (!SHGetFileInfoW(p, 0, sfi, sfi.length, SHGFI_ICON | (small ? SHGFI_SMALLICON : 0))) return null;
      const o = koffi.decode(sfi, 'SHFILEINFOW');
      if (!Number(o.hIcon)) return null;
      return hiconToPng(o.hIcon); // 内部会销毁 shell 返回的 HICON
    } catch { return null; }
  }

  async function extractIcons(apps) {
    const crypto = require('crypto');
    // 提取算法版本：改图标链路（lnkInfo/关联解析/尺寸策略等）时 +1，目录与 hash 同时变化，旧缓存整体失效
    const ICON_CACHE_VER = 4;
    const userData = app.getPath('userData');
    const outDir = path.join(userData, `icon-cache-v${ICON_CACHE_VER}`);
    fs.mkdirSync(outDir, { recursive: true });
    // 清理旧版本图标缓存，只删本应用 userData 下严格匹配 icon-cache-vN 且非当前版本的目录
    try {
      for (const name of fs.readdirSync(userData)) {
        if (!/^icon-cache-v\d+$/.test(name) || name === `icon-cache-v${ICON_CACHE_VER}`) continue;
        const target = path.join(userData, name);
        if (fs.statSync(target).isDirectory()) fs.rmSync(target, { recursive: true, force: true });
      }
    } catch { /* 旧缓存清理失败不影响启动 */ }
    const idOf = (p) => crypto.createHash('md5').update(`${ICON_CACHE_VER}|${p}`).digest('hex').slice(0, 12);
    iconCache = { dir: outDir, idOf, allowed: new Set(apps.map((a) => a.path.toLowerCase())) };
    const iconUrl = (p) => `${iconScheme}://icon/?p=${encodeURIComponent(p)}`;
    const missFile = path.join(outDir, 'missing.json');
    const readMissing = () => {
      try { return new Set(JSON.parse(fs.readFileSync(missFile, 'utf8'))); } catch { return new Set(); }
    };
    // 已确认无法提取图标的快捷方式记入 missing.json，避免每次启动都重跑提取
    const readCachedIcons = async () => {
      const missing = readMissing();
      const fresh = [];
      for (const a of apps) {
        const f = path.join(outDir, idOf(a.path) + '.png');
        if (!fs.existsSync(f)) { if (!missing.has(a.path)) return null; continue; } // 新应用 → 走增量提取
        fresh.push([a.path, f]);
      }
      const icons = {};
      await Promise.all(fresh.map(async ([p2, f]) => { icons[p2] = iconUrl(p2); }));
      return icons;
    };
    const finishIcons = (icons, tag) => {
      iconMap = icons;
      if (iconReadyResolve) { iconReadyResolve(); iconReadyResolve = null; }
      let dim = 'n/a';
      if (iconCache) { try { const sf0 = apps.map((a) => path.join(iconCache.dir, iconCache.idOf(a.path) + '.png')).find(fs.existsSync); if (sf0) { const b = fs.readFileSync(sf0); dim = `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; } } catch { /* 取样失败不致命 */ } }
      console.log(`[icons] ${tag} ${Object.keys(icons).length} @ ${dim}`);
      // 缓存命中是同步完成的，可能早于页面注册监听：等页面加载完再发，否则广播会被丢弃
      const win = getWindow();
      const sendIcons = () => { if (win && !win.isDestroyed()) win.webContents.send('icons-ready', icons); };
      if (win && !win.isDestroyed() && win.webContents.isLoading()) win.webContents.once('did-finish-load', sendIcons);
      else sendIcons();
      const sm = getSmoke(); if (sm) sm.onIconsReady();
    };
    // 缓存命中：直接回传；增量部分用 koffi 在主进程内提取（无子进程）
    const cached = await readCachedIcons();
    if (cached) return finishIcons(cached, 'cache hit');
    const missing = readMissing();
    const icons = {};
    for (const a of apps) {
      const f = path.join(outDir, idOf(a.path) + '.png');
      if (fs.existsSync(f)) { icons[a.path] = iconUrl(a.path); continue; }
      if (missing.has(a.path)) continue;
      const isLnk = /\.lnk$/i.test(a.path);
      const iconSrc = a.icon || a.path; // 系统 URI（ms-settings:）用指定 exe 作图标源
      // 应用执行别名（WindowsApps\mspaint.exe / wt.exe）是 reparse point，图标 API 读不了：
      // readlink 拿到 WindowsApps 包目录里的真实 exe，作为第二个图标候选
      let aliasTarget = null;
      if (!isLnk && !a.icon) {
        try { const t = fs.readlinkSync(iconSrc); if (t && fs.existsSync(t)) aliasTarget = t; } catch { /* 普通文件不是链接 */ }
      }
      const iconCands = aliasTarget ? [iconSrc, aliasTarget] : [iconSrc];
      const info = isLnk ? lnkInfo(a.path) : null;
      let effTarget = info && info.target;
      if (!effTarget && info && info.pidl && info.pidl.length > 6) { // IDList-only 快捷方式：SHGetPathFromIDListW 解 PIDL
        const out = Buffer.alloc(2084);
        if (SHGetPathFromIDListW(info.pidl, out)) { const s = readW(out); if (s) effTarget = s; }
      }
      let png = null;
      if (info && info.iconPath) { // ① 内嵌 IconLocation：声明式纯净图标，无快捷方式箭头
        const ipx = expandIconPath(info.iconPath);
        if (ipx) {
          let ip = ipx;
          if (!fs.existsSync(ip) && effTarget && !path.isAbsolute(ip)) ip = path.join(path.dirname(effTarget), ip); // 相对路径按目标目录解析
          if (fs.existsSync(ip)) png = iconPngFor(ip, info.iconIndex);
        }
      }
      if (!png && effTarget && fs.existsSync(effTarget)) png = iconPngFor(effTarget); // ② 快捷方式目标
      if (!png && !isLnk) { for (const c of iconCands) { png = iconPngFor(c); if (png) break; } } // ③ 非快捷方式的资源文件本身（exe 系统应用 / URI 图标源 / 别名解析目标）
      if (!png) { // ④ 关联图标：文档类目标（.pdf/.chm/.html/.txt）走注册表 DefaultIcon，再退 shell ICONLOCATION
        const cands = [];
        const ext = effTarget ? path.extname(effTarget).toLowerCase() : '';
        if (effTarget && fs.existsSync(effTarget) && DOC_EXTS.includes(ext)) {
          const di = docIconLocation(ext);
          if (di) cands.push(di);
        }
        if (effTarget && fs.existsSync(effTarget)) { const l = shellIconLocation(effTarget); if (l && l.path) cands.push(l.path + (l.index ? ',' + l.index : '')); }
        for (const c of iconCands) { const l = shellIconLocation(c); if (l && l.path) cands.push(l.path + (l.index ? ',' + l.index : '')); }
        for (const cand of cands) {
          let ip = cand, idx = 0;
          const ci = ip.lastIndexOf(',');
          if (ci > 0) { const nn = parseInt(ip.slice(ci + 1), 10); if (Number.isFinite(nn)) { idx = nn; ip = ip.slice(0, ci); } }
          ip = ip.replace(/^"|"$/g, '');
          ip = expandIconPath(ip);
          if (!ip) continue;
          if (!fs.existsSync(ip) && !path.isAbsolute(ip)) ip = path.join('C:\\Windows\\System32', ip);
          if (fs.existsSync(ip)) { png = iconPngFor(ip, idx); if (png) break; }
        }
      }
      if (!png && effTarget && fs.existsSync(effTarget)) png = shellIconPng(effTarget, false) || shellIconPng(effTarget, true); // ⑤ 目标文件的 shell 图标（exe/dll 直取不加箭头）
      if (!png) { for (const c of iconCands) { png = shellIconPng(c, false) || shellIconPng(c, true); if (png) break; } } // ⑥ 最后兑底：shell 直取（此路会烤入快捷方式小箭头）
      if (png) { fs.writeFileSync(f, png); icons[a.path] = iconUrl(a.path); }
      else missing.add(a.path);
      await new Promise((r) => setImmediate(r)); // 逐个让出事件循环，避免主进程长时间阻塞
    }
    try { fs.writeFileSync(missFile, JSON.stringify([...missing])); } catch { /* 仅缓存用途 */ }
    finishIcons(icons, 'extracted');
  }


  function abortIcons() {
    if (iconReadyResolve) { iconReadyResolve(); iconReadyResolve = null; }
  }
  function resolveIconFile(p) {
    if (!iconCache || !iconCache.allowed.has(p.toLowerCase())) return null;
    return path.join(iconCache.dir, iconCache.idOf(p) + '.png');
  }
  // 启动应用前解析快捷方式的真实目标，用于在已有窗口时先聚焦/还原（而不是再开一个新实例）
  function launchTargetOf(p) {
    if (!/\.lnk$/i.test(p)) return /^[a-zA-Z]:[\\/]/.test(p) ? p : ''; // URI（ms-settings:）没有可聚焦的进程
    const info = lnkInfo(p);
    return (info && info.target) || '';
  }
  return {
    scanApps, extractIcons, abortIcons, resolveIconFile, launchTargetOf, pngEncode,
    get iconReady() { return iconReady; },
    get iconMap() { return iconMap; },
    get iconCache() { return iconCache; },
  };
}

module.exports = { createApps };
