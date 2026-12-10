# MateTV Desktop

> 非官方作品 · 个人学习与界面还原用途 · 与华为技术有限公司无任何关联、授权或背书关系

把华为 MateTV 智慧屏风格的卡片式桌面搬到 Windows：壁纸、大时钟与天气、多屏卡片、3×3 大文件夹、双区 Dock，以及一套「长按确认键整理桌面」的 TV 交互体系。

![桌面首页](docs/screenshots/home.png)

程序是一个**不透明、普通 Z 序最底**的窗口，并不替换 Explorer：桌面图标照常可点，Win+D、全屏应用都不受影响。

## 特性

- **鸿蒙风格桌面骨架**：状态栏、多屏横向翻页、卡片网格、屏幕指示条、玻璃质感 Dock、追光光标与卡片视差
- **TV 交互体系**：800ms 长按 = 遥控器 OK 键长按；松开保留菜单，按住不放直接移动则进入拖拽；图标抖动 + iOS 式 ghost 排序，顺序持久化
- **桌面空白菜单**：整理桌面 / 添加卡片 / 更换壁纸 / 新建拓展屏 / 桌面设置 / 恢复卡片 / 显示原桌面
- **高清应用图标**：`PrivateExtractIconsW` 从开始菜单快捷方式取 **256×256 原生大图标**（不再把 32px 小图拉伸放大），托盘与 EXE 图标为 9 帧独立绘制的多尺寸 ICO
- **真实使用**：开始菜单扫描、启动应用、最近使用、Open-Meteo 天气、系统音量、托盘常驻、设置面板、开机自启

## 截图

| 首页 | 整理模式 | 桌面空白菜单 |
| --- | --- | --- |
| ![首页](docs/screenshots/home.png) | ![整理模式](docs/screenshots/organize.png) | ![空白菜单](docs/screenshots/blank-menu.png) |

拖拽排序见 [organize-drag.png](docs/screenshots/organize-drag.png)，设置面板见 [settings.png](docs/screenshots/settings.png)。

## 快速开始

环境：**Windows 10 / 11 x64**、Node.js 18+。

```bash
npm install
npm start
```

Electron 二进制下载慢时可用镜像：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js
```

常用操作：

- 单击图标启动应用；**长按 800ms** 或**右键**打开 TV 列表菜单
- 桌面空白处长按 / 右键 → 桌面菜单；整理模式下拖动图标排序，Esc 或「完成」退出并保存
- PageUp / PageDown 翻页；Enter、Space 长按、ContextMenu 键等价于遥控器确认键 / 菜单键
- 托盘菜单：显示桌面、选择壁纸（图片/视频）、退出；`Ctrl+Alt+M` 唤出，`Ctrl+Alt+H` 最小化

配置与图标缓存位于 `%APPDATA%/mate-tv-desktop/`（`config.json`、`icon-cache-v2/`），不随仓库分发。

## 打包

```bash
npm run dist
# → dist/MateTV-Desktop-0.1.0-portable.exe （约 138 MB，免安装便携版）
```

使用 electron-builder 的 `portable` 目标；`asar: false` 以便字体与脚本按原路径读取。未配置代码签名证书时 EXE 为未签名，首次运行可能被 Windows SmartScreen 拦截。

> 修改图标资源后先执行 `npm run gen-icon`，重新生成 `assets/tray.ico`、`assets/tray.png`、`build/icon.ico`、`build/icon.png`。

## 交互矩阵

交互参数依据华为官方支持文档定标（[桌面介绍](https://consumer.huawei.com/cn/support/content/zh-cn16064481)、[长按需超过 800ms](https://consumer.huawei.com/cn/support/content/zh-cn16068012)、[松开按键才保留菜单](https://consumer.huawei.com/cn/support/content//zh-cn16068011)、[遥控器按键定义](https://consumer.huawei.com/cn/support/content/zh-cn16064473)）。

| 输入 | 非整理态 | 整理态 |
| --- | --- | --- |
| 短按 / 单击 | 打开应用或卡片 | 选中（弹 TV 列表菜单，不启动应用） |
| 按住 800ms | 进整理模式 + 弹编辑菜单（带进度环） | — |
| 按住不松直接移动 | 菜单消失 → 开始拖拽排序 | 按下即拖 |
| 松开按键 | 菜单保留（OK 键松开语义） | 图标落位并保存 |
| 右键图标 | 该项 TV 列表菜单 | 同左 |
| 右键 / 长按桌面空白 | 桌面菜单 / 编辑页面工具条 | 完成整理 |
| Esc / 返回键 / 完成 | 关闭当前弹层 | 退出整理并保存 |
| Enter、Space 长按、ContextMenu 键 | 遥控器确认键 / 菜单键等价 | 同左 |

所有图标菜单自带「整理桌面 / 完成整理」；原生 `confirm()` 已全部替换为 TV 风格列表确认菜单。排序支持 Dock 常用区、首页 3×3 文件夹、拓展屏、影视宽卡的同区排序与跨区移动。

## 工作原理

常见资料会把这类程序描述为 WorkerW 嵌入，本项目实际采用更简单的方案：

- `main.js` 创建全屏、无边框、不透明窗口，用 `SetWindowPos(HWND_BOTTOM)` 置于普通窗口 Z 序最底，失焦自动沉底
- 不做透明合成、不做点击穿透状态机，因此桌面图标、Win+D、全屏视频都保持原生行为
- `koffi` 免编译调用 `user32.dll`；`preload.js` 通过 `contextBridge` 暴露最小 IPC 面
- 舞台按 1536×864 设计稿等比 `zoom` 适配任意分辨率与 Windows 显示缩放

## 目录结构

```
main.js  preload.js          主进程 / contextBridge 安全桥
renderer/                    index.html、css/、js/、fonts/（含字体许可原文）
scripts/                     运行时与构建脚本（图标生成、图标提取、系统音量）
tools/                       一次性素材加工脚本（需自备设计资产，不参与运行与打包）
assets/  build/              托盘 / 应用图标（多尺寸 ICO + PNG）
docs/screenshots/            精选截图
docs/DEVELOPMENT.md          界面还原过程、校准数据与历次重构记录
LICENSE  NOTICE.md  CONTRIBUTING.md
```

开发过程稿、日志与备份文件保留在本地但不入库，见 `.gitignore`。

## 已知限制

- 仅支持 Windows，暂为单显示器（每个屏幕各开一个窗口尚未实现）
- 首页三张大卡片走 TV 编辑菜单，不参与网格排序；「最近使用」是时间序只读区，只能拖出
- 视频壁纸为软件解码，GPU 占用仍有优化空间
- 打包体积主要来自内置 HarmonyOS Sans 字体（7 个字重约 57 MB）

## 许可与声明

- 代码采用 **MIT** 许可，见 [LICENSE](LICENSE)
- 第三方资产（HarmonyOS Sans 字体、HarmonyOS 图标矢量、商标与免责声明）见 **[NOTICE.md](NOTICE.md)**
- 本项目不含任何华为官方系统文件；界面上的应用图标在用户本机运行时提取

## 参考

- 华为支持文档：[桌面介绍](https://consumer.huawei.com/cn/support/content/zh-cn16064481) · [长按 800ms 阈值](https://consumer.huawei.com/cn/support/content/zh-cn16068012) · [菜单消失说明](https://consumer.huawei.com/cn/support/content//zh-cn16068011) · [遥控器按键定义](https://consumer.huawei.com/cn/support/content/zh-cn16064473)
- 相关项目：[Seelen UI](https://github.com/eythaann/Seelen-UI) · [Lively Wallpaper](https://github.com/rocksdanister/lively) · [Rainmeter](https://github.com/rainmeter/rainmeter)
