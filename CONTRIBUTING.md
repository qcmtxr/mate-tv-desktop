# 贡献指南

## 开发环境

- Windows 10 / 11（x64）——主进程依赖 Win32 API 与原生助手，暂不支持其他平台
- Node.js 18+、npm
- 建议开启 Windows 显示缩放 100%~150% 各测一遍（舞台使用 `zoom` 等比缩放）

```bash
npm install
npm start
```

若 Electron 二进制下载慢，可使用镜像后重装：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js
```

## 代码分层

| 路径 | 职责 |
| --- | --- |
| `main.js` | 主进程：窗口 Z 序、托盘、IPC、开始菜单扫描、图标提取调度、配置持久化 |
| `smoke/` | 冒烟自检台（仅 `SMOKE_TEST=1` 时加载，不进生产打包） |
| `preload.js` | `contextBridge` 安全桥，渲染进程只通过它访问主进程能力 |
| `renderer/index.html` | DOM 骨架、SVG 图标遮罩定义 |
| `renderer/css/style.css` | 设计令牌、卡片 / Dock / 菜单 / 整理模式样式 |
| `renderer/js/*.js` | 数据层、UI 组装、TV 交互内核、拖拽排序 |
| `scripts/` | 运行时或构建期脚本（`gen-icon.js`、`build-helper.js`、`matetv-helper.exe`） |
| `native/helper/` | 原生助手源码（系统信息与 SMTC 通道；`npm run build-helper` 构建） |
| `tools/` | 一次性素材加工脚本（需自备设计资产）+ `check-syntax.js`（`npm run check` 语法门禁，CI 使用）；均不参与运行与打包 |
| `assets/`、`build/` | 托盘 / 应用图标资源 |
| `docs/` | 截图、开发记录 |

## 提交前自检

```powershell
npm run check                         # 全部 JS 语法检查（含主进程模块、冒烟与工具脚本）
npm run gen-icon                      # 图标资源变更后重新生成多尺寸 ICO
npm run dist                          # dist/win-unpacked + MateTV-Desktop-<版本>-win.zip + -setup.exe
```

冒烟自检（PowerShell；本项目只支持 Windows，Linux/macOS 的 `env VAR=1` 写法无效）：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue   # 必须清除，否则 Electron 当成 Node 直接退出
$env:SMOKE_TEST = '1'; $env:SMOKE_NO_MEDIA = '1'
$env:SMOKE_USERDATA = "$PWD\userData-smoke-local"                     # 隔离配置目录（已被 .gitignore 忽略）
$env:SMOKE_LAYOUT = '1';  .\node_modules\electron\dist\electron.exe .  # 有断言、失败非零退出
$env:SMOKE_WINDOW_CLOSE = '1'; .\node_modules\electron\dist\electron.exe .  # 关窗收敛为最小化
$env:SMOKE_ICONS = '1'; .\node_modules\electron\dist\electron.exe .  # 图标全量提取与截图（无断言）
```

> 本机环境若设置了 `ELECTRON_RUN_AS_NODE=1`，运行 Electron 前必须清除，否则不会启动 GUI。
> 冒烟结束会自动退出并还原测试前的布局配置；带断言的场景失败时以非零退出码结束，可直接用于 CI。
> 建议始终带 `SMOKE_USERDATA` 指向仓库内独立目录（已被 `.gitignore` 忽略），避免读写真实 `%APPDATA%` 配置。

改动交互时请同步更新 `README.md` 的交互矩阵；改动视觉请附一张 `docs/screenshots/` 下的截图。

## 素材合规

- 不要提交任何华为官方设计稿、Sketch 源文件、系统镜像或专有程序。
- 新增界面图标优先使用自有矢量素材；若引用第三方资产，需在 `NOTICE.md` 中登记来源与授权。
- 不要提交 `%APPDATA%/mate-tv-desktop/` 下的配置、壁纸或图标缓存。

## 提交规范

使用简短的中文或英文提交信息，推荐 `类型: 简述`（如 `fix: 高清图标提取`、`feat: 整理模式`）。一个提交聚焦一件事。
