# MateTV Desktop

把华为 MateTV 智慧屏风格的卡片式桌面搬到 Windows：壁纸层、首页卡片（时间天气、音乐、影视 / 常用）、多屏拓展页、双区玻璃 Dock、全局搜索与控制中心，以及一套「长按确认键整理桌面」的 TV 交互。

![桌面首页](docs/screenshots/home.png)

> **非官方作品**：个人学习与界面还原用途，与华为技术有限公司不存在任何关联、授权或背书关系。第三方资产与免责声明见 [NOTICE.md](NOTICE.md)。

| 平台 | 许可 | 当前版本 | 下载 |
| --- | --- | --- | --- |
| Windows 10 / 11 x64 | MIT + No-Claude | [v0.2.5](https://github.com/qcmtxr/mate-tv-desktop/releases/tag/v0.2.5) | [Releases](https://github.com/qcmtxr/mate-tv-desktop/releases/latest) |

## 特性

- **首页卡片**：4 列 bento 栅格。音乐宽卡占 2 列，实时显示 Windows 媒体会话与常驻歌词；「影视」「常用」两张 3×3 文件夹卡各放最多 9 个应用，支持重命名（最多 12 字）。卡片可长按 / 右键删除，用「恢复首页布局」可一键找回。
- **音乐卡**：没有媒体会话时作为启动器（黑胶唱片 + 已绑定应用，点击打开）；检测到 SMTC 会话即切换 Now Playing：160px 封面、歌名、「歌手 · 专辑」、两行歌词、细进度条 `m:ss / m:ss` 与上一首 / 播放暂停 / 下一首。封面右上角状态点区分播放（青绿）/ 暂停（琥珀），浅色壁纸自动切墨字，尊重 `prefers-reduced-motion`。
- **常驻歌词**：播放态随进度高亮当前行 + 下一行；无时间轴歌词取中段两行静态显示；无结果或关闭匹配时静默隐藏。LRCLIB 优先，无结果回退网易云音乐公开接口，返回前统一繁转简。请求只带歌名 / 歌手（LRCLIB 另带专辑、时长），由主进程发起，可在 **MateTV 设置 → 系统与隐私 → 在线歌词匹配** 关闭。
  - **播放器前提**：依赖 Windows SMTC（Win10 1809+）。网易云音乐 Win32 客户端默认不注册会话，需在 设置 → 常规 → 系统 勾选「开启SMTC」并切歌一次生效；QQ 音乐、Spotify、Apple Music、浏览器内媒体等遵循 SMTC 的播放器无需设置。
- **拓展页与跟手切页**：`PageUp` / `PageDown`、页码光点或滚轮横滑切页；在非卡片空白处横向拖动时当前页 1:1 跟手位移，过界带阻尼，松手按位移距离或轻扫速度切入下一页 / 回弹。首页左上为时间、日期、星期、农历与天气胶囊，按左上壁纸亮度自动切白字 / 墨字；切到拓展页时改为右上角小玻璃时钟，由同一开关控制，删除「时间天气」卡片后也不再后台拉取天气与定位。
- **双区玻璃 Dock**：常驻区最多 6 个（可在「自定义常驻 Dock」勾选增删）；历史区只显示最近 30 分钟内打开过的应用（最多 3 个），过期自动收起，悬停可看打开时间。
- **全局搜索**：`Ctrl+K` 或右上角搜索键唤起。空输入给 4 个快捷入口（MateTV 设置 / 更换壁纸 / 整理桌面 / 全部应用），输入后按「应用 / 功能 / 页面」检索，`↑↓` 循环选择，`Enter` 直达，输入法组词期间不误触。
- **控制中心**：WLAN 与蓝牙当前状态、夜间光 / 深色模式快捷入口，亮度与音量滑杆，以及 MateTV 设置 / Windows 设置入口。
- **整理桌面**：Dock、文件夹卡、拓展页共用一套整理态，支持同区排序、跨区移动、添加与移除；跨区拖入已满文件夹时与落点项换位。工具条集中提供添加卡片、常驻 Dock、更换壁纸与完成。鼠标与遥控器共用同一套 800ms 长按 / 右键语义，菜单精简到每个对象只留高频动作。
- **系统联动**：从开始菜单快捷方式与注册表卸载表提取应用及 256×256 原生图标，自动过滤卸载器、帮助文档、网页链接等非应用项并按多版本去重；启动已运行的应用时先还原其窗口；Open-Meteo 天气 + 三路 IP 定位（BigDataCloud → GeoJS → ipapi.is）；系统音量与亮度；托盘常驻、开机自启、可选全屏模式（任务栏自动隐藏，鼠标移到底边可唤出，退出时还原）；`Alt+F4` / 任务栏关闭只收敛为最小化，不留下僵尸进程。
- **内置壁纸**：5 张随包壁纸（暮色山脊 / 日照金山 / 星河山峦 / 冰川河谷 / 徽州秋色）在「MateTV 设置 → 外观」一键切换，首次启动默认使用第一张；也可选择本地图片或视频。
- **统一玻璃材质**：所有玻璃面共用一套奶白厚纱令牌（26% 起底、1px 白描边、双层高光、24px 圆角、`blur(28px) saturate(1.2)`），按阅读密度分四级：L1 轻玻璃（卡片 / Dock / 拓展页）、L2 中玻璃（控制中心 / 抽屉）、L3 阅读玻璃（设置 / 搜索）、L4 强玻璃（菜单 / 弹窗）；L2–L4 面板固定墨字令牌，浅色 / 深色壁纸下保持可读。模糊由「毛玻璃效果」开关统一控制。

## 截图

| 首页 | 整理模式 | 拖动排序 |
| --- | --- | --- |
| ![首页](docs/screenshots/home.png) | ![整理模式](docs/screenshots/organize.png) | ![拖动排序](docs/screenshots/organize-drag.png) |

| 桌面空白菜单 | MateTV 设置 | 控制中心 |
| --- | --- | --- |
| ![空白菜单](docs/screenshots/blank-menu.png) | ![设置](docs/screenshots/settings.png) | ![控制中心](docs/screenshots/control.png) |

| 全局搜索 | 播放 + 常驻歌词 | 静态歌词（无时间轴） |
| --- | --- | --- |
| ![搜索](docs/screenshots/search.png) | ![歌词](docs/screenshots/music-lyrics.png) | ![静态歌词](docs/screenshots/music-lyrics-plain.png) |

| 暂停（歌词保留） | 播放态 | 启动器态 |
| --- | --- | --- |
| ![暂停歌词](docs/screenshots/music-lyrics-paused.png) | ![播放](docs/screenshots/music-playing.png) | ![启动器态](docs/screenshots/music-launcher.png) |

## 下载与安装

包装版在 [Releases](https://github.com/qcmtxr/mate-tv-desktop/releases/latest) 发布，源码同步开源（`main` 分支，MIT + No-Claude 附加条款，见 [LICENSE](LICENSE)）：

| 文件 | 说明 | 大小 |
| --- | --- | --- |
| `MateTV-Desktop-0.2.5-setup.exe` | NSIS 安装版，可选安装目录，带开始菜单 / 桌面快捷方式 | 约 141 MB |
| `MateTV-Desktop-0.2.5-win.zip` | 免安装版，解压即用 | 约 173 MB |
| `Source code (zip / tar.gz)` | 源码归档，对应 tag `v0.2.5` | — |

- 当前未配置代码签名，首次运行可能被 SmartScreen 拦截，选「更多信息 → 仍要运行」即可。
- 配置、壁纸与图标缓存位于 `%APPDATA%/mate-tv-desktop/`（`config.json`、`wallpapers/`、`icon-cache-v3/`），不随仓库分发。

## 从源码运行

环境：**Windows 10 / 11 x64**、**Node.js 18+**。

```powershell
git clone https://github.com/qcmtxr/mate-tv-desktop.git
cd mate-tv-desktop
npm ci
npm start
```

Electron 二进制下载慢时，先设镜像再补装：

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
node node_modules/electron/install.js
```

## 自检

```powershell
npm run check
```

语法门禁会检查全部主进程模块、渲染层脚本、冒烟测试台与工具脚本。交互冒烟（布局 / 设置 / 玻璃材质 / 拓展页 / 天气请求 / 窗口关闭 / 安全契约等场景）需要 Windows 图形会话与隔离的 `SMOKE_USERDATA`，完整 PowerShell 命令见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 打包

```powershell
npm run dist
```

输出在 `dist/`：`win-unpacked/MateTV Desktop.exe`（免安装目录版）、`MateTV-Desktop-<版本>-win.zip`、`MateTV-Desktop-<版本>-setup.exe`。打包工具下载受阻时设置 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`。

- `asar: true`，`koffi` 原生模块与 `scripts/` 通过 `asarUnpack` 外置。
- 未配置证书时产物未签名；改用 `dir` 原地重建时请先关闭正在运行的旧进程。
- 修改 `assets/`、`build/` 图标资源后执行 `npm run gen-icon` 重新生成多尺寸 ICO / PNG。

## 使用与快捷键

| 输入 | 非整理态 | 整理态 |
| --- | --- | --- |
| 短按 / 单击 | 打开应用或卡片 | 选中并弹出 TV 列表菜单（不启动应用） |
| 按住 800ms | 进入整理模式 + 弹出编辑菜单（带进度环） | — |
| 按住不松直接移动 | 菜单消失 → 开始拖拽排序 | 按下即拖 |
| 松开按键 | 菜单保留（OK 键松开语义） | 图标落位并保存 |
| 右键图标 / Dock 项 / 卡片 | 该项高频动作菜单 | 同级菜单 |
| 右键或长按桌面空白 | 桌面菜单（整理桌面 / 更换壁纸… / MateTV 设置 / 显示原桌面；布局改动后出现恢复默认布局） | 「完成整理」退出并保存 |
| `Esc` / 返回 | 关闭当前弹层；拓展页上再按返回首页 | 退出整理并保存 |
| `Enter` / 长按 `Space` / `ContextMenu`（`Shift+F10`） | 等价遥控器确认键 / 菜单键 | 同左 |

其他操作：

- 桌面空白菜单、托盘、搜索与设置面板统一使用「MateTV 设置」入口；「整理桌面」是 Dock、文件夹卡与拓展页的统一编辑入口。
- 搜索 / 抽屉搜索 / 重命名输入框内右键弹出系统编辑菜单（剪切 / 复制 / 粘贴 / 全选），不抢输入焦点。
- 托盘菜单：显示 MateTV 桌面、MateTV 设置、显示原桌面 (Win+D)、选择壁纸…、毛玻璃高斯模糊、开机自启、退出。退出走托盘「退出」或 **MateTV 设置 → 系统与隐私 → 退出 MateTV**；`Alt+F4` 与任务栏关闭只会最小化。
- 检查更新：**MateTV 设置 → 系统与隐私 → 检查更新** 手动查询 GitHub Releases，发现新版本时打开 Release 下载页；启动时不自动联网请求。
- 全局快捷键：`Ctrl+K` 全局搜索，`PageUp` / `PageDown` 翻页，`Home` 回首页，`Ctrl+Alt+M` 唤出并置底，`Ctrl+Alt+H` 最小化 / 恢复。
- 方向键按几何位置移动焦点（遥控器式空间导航），滑杆与输入框内保留原生左右键行为。

## 工作原理

常见资料把这类程序描述为 WorkerW 嵌入，本项目用的是更简单的方案：

- `main.js` 创建全屏、无边框、不透明窗口，用 `SetWindowPos(HWND_BOTTOM)` 置于普通窗口 Z 序最底，失焦自动沉底；
- 不做透明合成与点击穿透状态机，所以桌面图标、`Win+D`、全屏视频都保持原生行为，程序也不替换 Explorer；
- `koffi` 免编译调用 `user32.dll` 等 Win32 API；渲染进程启用 `sandbox` 与 `contextIsolation`，`preload.js` 只暴露白名单 IPC，主进程再校验来源与参数；
- 壁纸经 `matetv-wallpaper://` 自定义协议流式读取，应用图标经 `matetv-icon://` 按需加载并做长缓存；
- 舞台按 1536×864 设计稿等比缩放（同时受宽高约束），适配任意分辨率与 Windows 显示缩放。

## 隐私与网络请求

所有网络请求都按需发起，不带账号、设备标识或使用记录。**歌词请求由主进程发起；天气与 IP 定位由渲染进程（沙箱内的 Chromium）直接发起**，域名由 `renderer/index.html` 的 CSP `connect-src` 白名单限定。关闭「在线歌词匹配」后不再发起任何歌词请求；删除「时间天气」卡片后不再发起天气与定位请求。

| 服务 | 用途 | 发送数据 | 触发条件 |
| --- | --- | --- | --- |
| Open-Meteo | 天气 | 经纬度 | 时间天气卡片刷新（约 30 分钟，失败 60 秒重试） |
| BigDataCloud → GeoJS → ipapi.is | IP 反查城市 | 请求方出口 IP（服务端自然获取） | 天气定位，依次回退 |
| LRCLIB | 歌词匹配（主源） | 歌名、歌手、专辑、时长 | 播放态且开启在线歌词匹配 |
| 网易云音乐公开接口 | 歌词匹配（兜底） | 歌名、歌手（搜索词）、曲目 ID | 同上 |

上表前两行（天气、IP 定位）在渲染进程发起，后两行（歌词）在主进程发起；除此之外应用不访问任何外部网络。

应用图标从本机开始菜单快捷方式与注册表卸载表运行时提取，缓存于 `%APPDATA%/mate-tv-desktop/icon-cache-v3/`，不随仓库分发。

## 目录结构

```
main.js  preload.js          主进程组合根 / contextBridge 安全桥
main/                        主进程模块（apps / config / lyrics / media / system / t2s / win32）
renderer/                    index.html、css/、js/（app / boot / data / focus / hmos-icons / lunar）、fonts/
scripts/                     运行时与构建脚本（gen-icon.js、build-helper.js、matetv-helper.exe）
tools/                       一次性素材加工脚本（需自备设计资产）+ check-syntax.js（npm run check 语法门禁，CI 使用）；均不参与运行与打包
smoke/                       冒烟自检台（仅 SMOKE_TEST=1 时加载，不进打包）
assets/  build/              托盘 / 应用图标（多尺寸 ICO + PNG）、5 张内置壁纸
docs/                        截图、版本基线、开发记录与发布说明
.github/workflows/build.yml  Windows CI（语法检查 + 非阻塞冒烟门禁 + 打包产物上传）
```

开发过程稿、日志、dist 与本地用户数据不入库，见 `.gitignore`。

## 已知限制

- 仅支持 Windows 10 / 11 x64，暂只支持单显示器。
- 音乐播放态依赖播放器注册 SMTC；不上报时间轴的播放器按本地时钟估算进度，拖进度条或中途启动会有偏移。
- 视频壁纸为软件解码，GPU 占用仍有优化空间；包体积主要来自 Electron 运行时、内置 HarmonyOS Sans 字体（3 个字重约 24 MB）与 5 张内置壁纸（约 10 MB）。
- 发布包未签名。

## 参与贡献

欢迎 Issue 与 PR，约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。改动交互时同步更新本文件的交互矩阵；改动视觉请附 `docs/screenshots/` 截图。版本变更见 [CHANGELOG.md](CHANGELOG.md)，历史设计记录见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

## 许可与声明

- 代码基于 **MIT** 许可并附加 **No-Claude** 条款：禁止 Anthropic PBC 及其关联方使用本项目，也禁止将本项目代码用于 Claude、Claude Code、Claude API 等产品或自动化系统，完整条款见 [LICENSE](LICENSE)。该附加条款使本许可不再符合 OSI 开源定义；v0.2.0 及更早已按纯 MIT 发布的版本无法追溯变更。
- 第三方资产（HarmonyOS Sans 字体、HarmonyOS 图标矢量、OpenCC 映射表、内置壁纸等）与外部网络服务清单见 [NOTICE.md](NOTICE.md)。
- 本项目不含任何华为官方系统文件；界面上的应用图标在用户本机运行时提取。
- 本项目为个人学习性质的界面还原作品，与华为技术有限公司无任何关联、授权或背书。

## 参考

- 华为支持文档：[桌面介绍](https://consumer.huawei.com/cn/support/content/zh-cn16064481) · [长按 800ms 阈值](https://consumer.huawei.com/cn/support/content/zh-cn16068012) · [菜单消失说明](https://consumer.huawei.com/cn/support/content//zh-cn16068011) · [遥控器按键定义](https://consumer.huawei.com/cn/support/content/zh-cn16064473)
- 华为设计资源：[设计资源库](https://developer.huawei.com/consumer/cn/design/resource/) · [动效属性](https://developer.huawei.com/consumer/cn/doc/doccenter-ux-design/animation-attributes-0000001797117229)
- 相关项目：[Seelen UI](https://github.com/eythaann/Seelen-UI) · [Lively Wallpaper](https://github.com/rocksdanister/lively) · [Rainmeter](https://github.com/rainmeter/rainmeter)
