# 贡献指南

## 开发环境

- Windows 10 / 11（x64）——主进程依赖 Win32 API 与 PowerShell，暂不支持其他平台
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
| `scripts/` | 运行时或构建期脚本（`gen-icon.js`、`sysinfo.ps1`） |
| `tools/` | 一次性素材加工脚本，需自备设计资产，不参与运行与打包 |
| `assets/`、`build/` | 托盘 / 应用图标资源 |
| `docs/` | 截图、开发记录 |

## 提交前自检

```bash
node --check main.js
node --input-type=module --check < renderer/js/app.js
npm run gen-icon                      # 图标资源变更后重新生成多尺寸 ICO
env -u ELECTRON_RUN_AS_NODE SMOKE_TEST=1 SMOKE_ORGANIZE=1 electron .   # 交互回归
env -u ELECTRON_RUN_AS_NODE SMOKE_TEST=1 SMOKE_ICONS=1 electron .      # 图标全量提取与截图
npm run dist                         # Windows 免安装目录版（dist/win-unpacked）
```

> 本机环境若设置了 `ELECTRON_RUN_AS_NODE=1`，运行 Electron 前必须清除，否则不会启动 GUI。
> 冒烟结束会自动退出并还原测试前的布局配置。

改动交互时请同步更新 `README.md` 的交互矩阵；改动视觉请附一张 `docs/screenshots/` 下的截图。

## 素材合规

- 不要提交任何华为官方设计稿、Sketch 源文件、系统镜像或专有程序。
- 新增界面图标优先使用自有矢量素材；若引用第三方资产，需在 `NOTICE.md` 中登记来源与授权。
- 不要提交 `%APPDATA%/mate-tv-desktop/` 下的配置、壁纸或图标缓存。

## 提交规范

使用简短的中文或英文提交信息，推荐 `类型: 简述`（如 `fix: 高清图标提取`、`feat: 整理模式`）。一个提交聚焦一件事。
