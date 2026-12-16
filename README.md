# MateTV Desktop

> 非官方作品 · 个人学习与界面还原用途 · 与华为技术有限公司无任何关联、授权或背书关系

把华为 MateTV 智慧屏风格的卡片式桌面搬到 Windows：壁纸、大时钟与天气、首页四张内容卡、多屏拓展页、双区玻璃 Dock、全局搜索、控制中心，以及一套「长按确认键整理桌面」的 TV 交互体系。

![桌面首页](docs/screenshots/home.png)

程序是一个**不透明、普通 Z 序最底**的窗口，并不替换 Explorer：桌面图标照常可点，Win+D、全屏应用都不受影响。

## 特性

- **首页四张内容卡**：影视宽卡、最近使用、华为风音乐卡、3×3 常用文件夹；音乐卡无播放时优先打开本机音乐应用（长按 / 右键「更换音乐应用…」可指定任意已安装应用，抽屉顶部「自动匹配」可取消指定；自动匹配覆盖网易云/QQ 音乐/酷狗/酷我/咪咕/汽水、Spotify/Apple Music/iTunes/YouTube Music/Tidal/Amazon Music、foobar2000/MusicBee/AIMP/VLC/Media Player 等常见播放器），未安装时打开 Windows 音乐库；**检测到任意 Windows 媒体会话（SMTC，Win10 1809+）时切到播放态**：显示歌曲 / 歌手 / 专辑与「播放中 / 已暂停」标签，支持播放/暂停、上一首、下一首；有封面则显示 112px 专辑封面，没有封面时用中性音符封面，不借用无关应用图标，也不限制播放器品牌（Spotify、Apple Music、foobar2000、VLC、浏览器内的 YouTube/B 站等均可）
- **双区独立玻璃 Dock**：常用区支持统一整理与拖拽排序，也可在抽屉的「自定义常驻 Dock」里勾选添加 / 移除；历史 Dock 是独立时间线，显示最近最多 3 个真实使用应用，允许与其他区域重复，悬停可查看最近打开时间
- **全局搜索**：`Ctrl+K` 唤起，统一检索应用、操作、设置与页面，支持分组、匹配高亮、空态推荐和键盘导航
- **右上角三键玻璃胶囊**：只留「搜索 / 控制中心 / 通知」三枚功能键，装在同一枚胶囊里；WLAN 状态、蓝牙、护眼、深色、亮度与音量全部收进控制中心（WLAN 未连接时控制中心键亮状态点），不再单列重复的网络键与 Windows 账户键
- **控制中心与通知**：WLAN SSID、蓝牙/护眼/深色模式快捷入口、亮度与音量滑杆、系统通知列表；弹层与 Dock 使用统一的浅色玻璃材质，打开按钮带激活态且三者互斥单开
- **TV / PC 统一交互**：800ms 长按对应遥控器 OK 键长按；松开保留菜单，按住直接移动则进入拖拽；方向键空间导航与鼠标 hover 使用一致动效，不显示 TV 专属蓝色焦点环
- **统一整理桌面**：Dock、影视卡、常用文件夹与拓展屏共用一种整理态，支持同区排序、跨区移动、添加与移除；固定区域自动避免重复应用
- **高清应用图标**：`PrivateExtractIconsW` 从开始菜单快捷方式提取 **256×256 原生大图标**，托盘与 EXE 使用多尺寸 ICO
- **真实系统联动**：Windows SMTC 媒体会话（播放状态 / 歌名歌手 / 封面 / 切歌与暂停，`scripts/smtc.ps1` 常驻通道）、开始菜单扫描、应用启动、Open-Meteo 天气、系统音量与亮度、托盘常驻、开机自启、Windows 设置快捷入口

## 截图

| 首页 | 整理模式 | 桌面空白菜单 |
| --- | --- | --- |
| ![首页](docs/screenshots/home.png) | ![整理模式](docs/screenshots/organize.png) | ![空白菜单](docs/screenshots/blank-menu.png) |

设置面板见 [settings.png](docs/screenshots/settings.png)。拖拽排序采用浮动图标与占位让位，松开自动保存。

## 快速开始

环境：**Windows 10 / 11 x64**、Node.js 18+。

```powershell
git clone https://github.com/qcmtxr/mate-tv-desktop.git
cd mate-tv-desktop
npm install
npm start
```

Electron 二进制下载慢时可在 PowerShell 中使用镜像：

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
node node_modules/electron/install.js
```

常用操作：

- 单击图标启动应用；**长按 800ms** 或**右键**打开精简的 TV 列表菜单（每项菜单只留该对象的高频动作，随舞台缩放，高分屏不再缩成半尺寸）；Dock「全部应用」键右键复用桌面菜单
- 搜索 / 抽屉搜索 / 重命名输入框内右键打开编辑菜单（剪切 / 复制 / 粘贴 / 全选，按状态置灰），不抢输入焦点
- `Ctrl+K` 或右上角搜索按钮打开全局搜索；方向键选择，Enter 执行，Esc 关闭
- 桌面空白处长按 / 右键打开桌面菜单（整理桌面 / 更换壁纸 / 桌面设置 / 显示原桌面，有已删卡片时出现恢复项）；整理模式下拖动图标排序，Esc 或「完成」退出并保存
- 设置 →「整理桌面」是 Dock、卡片与文件夹的统一编辑入口，不再使用独立 Dock 编辑态
- 整理工具条「常驻 Dock」或 Dock 图标右键「自定义常驻 Dock」可在抽屉中勾选常驻应用，添加 / 移除即时生效
- 右上角胶囊：搜索打开全局搜索、控制中心调整亮度 / 音量并进入 Windows 网络、蓝牙等设置、通知查看事件流；历史 Dock 悬停查看打开时间，右键可「不再显示」
- PageUp / PageDown 翻页；Enter、Space 长按、ContextMenu 键（或 Shift+F10）等价于遥控器确认键 / 菜单键
- 托盘菜单：显示桌面、选择壁纸（图片/视频）、退出；`Ctrl+Alt+M` 唤出，`Ctrl+Alt+H` 最小化

配置与图标缓存位于 `%APPDATA%/mate-tv-desktop/`（`config.json`、`icon-cache-v<算法版本>/`，当前 v3；目录名与缓存文件名的 hash 都含提取算法版本，改图标链路时整体失效重建），不随仓库分发。

## 打包

```bash
npm run dist
# → dist/win-unpacked/MateTV Desktop.exe （免安装目录版，整个目录约 384 MB；直接运行，约 1 秒启动）
# → dist/MateTV-Desktop-0.1.2-win.zip （同内容的压缩包，约 163 MB；解压一次后运行，约 1 秒启动）
# → dist/MateTV-Desktop-0.1.2-setup.exe （NSIS 安装版，约 131 MB；安装一次，从开始菜单 / 桌面启动）
```

`dir` 目标输出免安装目录，`zip` 与 `nsis` 是给分发的单文件：zip 解压一次即可运行，安装版装一次即可，两者都不会像已移除的 `portable` 那样每次启动都把约 384 MB 自解压到 `%TEMP%`（那会让启动慢十几秒）。`asar: true`，`koffi` 原生模块与 `scripts/` 通过 `asarUnpack` 外置。未配置代码签名证书时 EXE 为未签名，首次运行可能被 Windows SmartScreen 拦截。打包工具下载受阻时可用镜像：`$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"`。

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

右键菜单保持精简：桌面空白 / Dock「全部应用」只出 4 项左右的桌面菜单，图标 / Dock 项 / 卡片各只留 2–4 项高频动作，排序统一交给整理模式拖拽（右键不再放左移 / 右移）；原生 `confirm()` 已全部替换为 TV 风格列表确认菜单。排序支持 Dock 常用区、首页 3×3 文件夹、拓展屏、影视宽卡的同区排序与跨区移动。历史 Dock 不参与固定区域去重，始终按真实打开时间独立更新。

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
docs/screenshots/            当前版本精选截图
docs/DEVELOPMENT.md          界面还原过程、校准数据与历次重构记录
LICENSE  NOTICE.md  CONTRIBUTING.md
```

开发过程稿、日志与备份文件保留在本地但不入库，见 `.gitignore`。

## 已知限制

- 仅支持 Windows，暂为单显示器（每个屏幕各开一个窗口尚未实现）
- 首页四张卡通过统一整理模式或 TV 编辑菜单管理；「最近使用」是时间序只读区，只能拖出，不能直接排序
- 视频壁纸为软件解码，GPU 占用仍有优化空间
- 打包体积主要来自内置 HarmonyOS Sans 字体（3 个字重约 24 MB）

## 许可与声明

- 代码采用 **MIT** 许可，见 [LICENSE](LICENSE)
- 第三方资产（HarmonyOS Sans 字体、HarmonyOS 图标矢量、商标与免责声明）见 **[NOTICE.md](NOTICE.md)**
- 本项目不含任何华为官方系统文件；界面上的应用图标在用户本机运行时提取

## 参考

- 华为支持文档：[桌面介绍](https://consumer.huawei.com/cn/support/content/zh-cn16064481) · [长按 800ms 阈值](https://consumer.huawei.com/cn/support/content/zh-cn16068012) · [菜单消失说明](https://consumer.huawei.com/cn/support/content//zh-cn16068011) · [遥控器按键定义](https://consumer.huawei.com/cn/support/content/zh-cn16064473)
- 华为设计资源：[设计资源库](https://developer.huawei.com/consumer/cn/design/resource/) · [动效属性](https://developer.huawei.com/consumer/cn/doc/doccenter-ux-design/animation-attributes-0000001797117229)
- 相关项目：[Seelen UI](https://github.com/eythaann/Seelen-UI) · [Lively Wallpaper](https://github.com/rocksdanister/lively) · [Rainmeter](https://github.com/rainmeter/rainmeter)
