# MateTV Desktop

> 非官方作品 · 个人学习与界面还原用途 · 与华为技术有限公司无任何关联、授权或背书关系

把华为 MateTV 智慧屏风格的卡片式桌面搬到 Windows：壁纸、首页左上时间天气卡片（拓展页右上角小玻璃时钟）、首页三张内容卡、多屏拓展页、双区玻璃 Dock、全局搜索、控制中心，以及一套「长按确认键整理桌面」的 TV 交互体系。

![桌面首页](docs/screenshots/home.png)

程序是一个**不透明、普通 Z 序最底**的窗口，并不替换 Explorer：桌面图标照常可点，Win+D、全屏应用都不受影响。

## 特性

- **首页 bento 栅格（3 张卡，4 列单元）**：音乐宽卡占 2 列（570×272，Now Playing 主视觉：左侧 160px 大封面/唱片 + 右侧信息列与常驻歌词；清透玻璃，无底部渐变暗角 / 黑色遮罩 / 模糊背景）、「影视」文件夹卡（272×272 正方形，3×3 62px 图标，最多 9 个；无标题/计数顶栏）、「常用」文件夹卡（272×272 正方形，3×3 62px 图标，最多 9 个；无标题/计数顶栏）；网格改为 4 列 × 272px、列距 26px，整行下移 17px 让顶边保持原位、只向下加高 34px，三张卡底边齐平；卡片行按实际列数居中。原独立影视宽卡已降级为 folder 实例（不再单独维护一套宽卡视觉），原「最近使用」方卡已移除（使用记录仅用于最近 30 分钟历史 Dock 与自动文件夹）；点击文件夹卡空白进入对应管理抽屉，音乐卡保持独立实现（不接影视卡、不复用影视卡媒体组件）：
- **启动器态**：无 SMTC 会话时显示中性黑胶唱片主体（左侧 160px 唱片），唱片中心为已绑定/自动匹配音乐应用图标（无图标回退中性音符），右侧是应用名（24px）或「音乐库」与整行「打开应用 / 打开音乐库」胶囊按钮；未匹配应用时保留「未绑定」胶囊，点击卡片打开 Windows 音乐库
- **播放态**（Now Playing 构图，参考 Apple Music / HarmonyOS 音乐卡片的信息层级）：检测到任意 Windows 媒体会话（SMTC，Win10 1809+）即切入——左侧 160px 大圆角封面（24px 圆角 + 分层投影；无封面回退中性渐变音符封面，不借用无关应用图标）；右侧自上而下为 22px 加粗单行省略歌名、13px「歌手 · 专辑」、**常驻歌词两行**（当前行 15px 半粗高亮 / 下一行，左对齐并与歌名同轴）、4px 细进度条 + `m:ss / m:ss` 时间、以及 34/42px 圆形上一首 / 播放暂停 / 下一首（按会话能力显隐）。播放状态由封面右上角的状态点表示（播放青绿 / 暂停琥珀，不再占一行文字胶囊）；播放键降到 82% 白。切歌淡入、封面轻微呼吸、暂停即停，并尊重 `prefers-reduced-motion`；清透玻璃无模糊背景 / 深色 scrim / 底部渐变。浅色壁纸下全卡切深色 ink，进度/按钮/歌词同步换色保证对比度
- **常驻歌词（无需点击）**：有歌词时直接在信息列自动显示 当前行 / 下一行，与封面、歌名、进度和控制共存，不再有「歌词」切换按钮；同步歌词随 SMTC 进度（≤1Hz `pos` 或本地时钟）高亮推进，暂停冻结、恢复继续、切歌自动重新加载新曲目歌词；无时间轴歌词（如网易云部分曲目）取整份歌词中段静态显示 当前行 + 下一行；无歌词或设置关闭时歌词区静默隐藏，卡片仍保持完整播放态
  - **进度与数据**：`scripts/smtc.ps1` 读取 `GetTimelineProperties()`（按 `LastUpdatedTime` 外推播放位置）输出毫秒 `pos/dur`；封面只在元数据变化时下发，进度以 ≤1Hz 的轻量消息单独推送，只更新进度条宽度与时间文本，不重建整卡。**无时间轴兜底**：部分播放器（如网易云音乐开启 SMTC 后）只上报歌名 / 歌手 / 封面 / 播放状态，`pos/dur` 恒为 0——此时卡片改用本地时钟从检测到播放起推算位置，总时长取歌词匹配返回的曲目时长；无歌词或时长为 0 时显示已播 `m:ss` + 不确定进度条；暂停冻结、切歌归零。受限于播放器不上报时间轴，拖进度条或中途启动时位置会偏移，切歌后恢复准确
  - **播放器接入前提（SMTC）**：卡片播放态依赖 Windows 媒体会话（SMTC，Win10 1809+）。**网易云音乐 Win32 客户端默认不向系统注册会话**，须在 网易云音乐 → 设置 → 常规 → 系统 → 勾选「开启SMTC」（勾选后切一次歌生效）；不开启时 Windows 枚举到的会话数为 0，音乐卡只能作为启动器（点击打开应用），播放控制 / 进度 / 歌词都不会出现。QQ 音乐、Spotify、Apple Music、YouTube Music 网页版、浏览器内音视频等遵循 SMTC 的播放器无需额外设置
  - **保留能力**：播放/暂停/切歌、乐观更新回滚、无 SMTC 回退、长按/遥控器焦点与右键菜单；「更换音乐应用…」可指定任意已安装应用，抽屉顶部「自动匹配」可取消指定（覆盖网易云/QQ 音乐/酷狗/酷我/咪咕/汽水、Spotify/Apple Music/iTunes/YouTube Music/Tidal/Amazon Music、foobar2000/MusicBee/AIMP/VLC/Media Player 等常见播放器，不限制播放器品牌）
  - **歌词数据与隐私**：仅播放态由**主进程**懒加载请求歌词接口，网络请求不进入 renderer、不依赖任何账号；LRCLIB（`/api/get` 精确匹配 title/artist/album/duration，404 时回退 `/api/search` 打分挑选）优先，**无结果时回退到网易云音乐公开歌词接口**（按歌名 + 歌手搜索候选，按歌名/歌手/时长打分后取 LRC，覆盖 LRCLIB 未收录的中文与独立音乐）；8s 超时、512KB 响应上限、按曲目缓存含无结果负缓存、LRCLIB 429/503 遵守 `Retry-After` 冷却，失败或无结果时静默隐藏歌词区。请求只发送歌名 / 歌手（LRCLIB 另带专辑与时长），不发送设备或使用信息。返回前统一经内嵌 OpenCC 映射（`main/t2s.js`）繁转简，避免不同来源出现繁体/简体混排。可在 **MateTV 设置 → 系统与隐私 → 在线歌词匹配** 关闭；关闭后主进程不发起任何歌词网络请求
- **布局驱动与卡片注册表**：首页由 `homeLayout` 配置驱动（`[{id,type,span,...}]`，主进程白名单校验：列宽总和 ≤4、类型仅 `music` / `folder`、folder 实例按 `zone=video|folder` 绑定列表、标题截断、未知类型整体忽略不落盘）；`music` 单例（2 列）+ `folder` 实例（当前为影视 / 常用，卡片上不显示标题与计数，名称只用于无障碍与菜单），长按 / 右键卡片可删除、设置「恢复布局」或桌面菜单「恢复默认布局」一次复原；旧 `removedCards` 配置在首次启动迁移为布局。文件夹卡统一由模板 `tpl-card-folder` + `buildFolderCard` 生成，后续新增卡片类型只需注册 type 与校验即可，不再改首页 HTML 骨架
- **双区独立玻璃 Dock**：常用区最多 6 个常驻应用，支持统一整理与拖拽排序，也可在抽屉的「自定义常驻 Dock」里勾选添加 / 移除；历史 Dock 只显示**最近 30 分钟内**打开过的真实应用（最多 3 个），过期自动收起——没有近期使用时 0 个，随使用自然呈现 1 / 2 / 3 个，不再常驻旧历史；允许与其他区域重复，悬停可查看最近打开时间
- **全局搜索**：`Ctrl+K` 唤起；空查询只给 4 个快捷入口（MateTV 设置 / 更换壁纸… / 整理桌面 / 全部应用），输入后按「应用 / 功能 / 页面」单行列表检索，匹配高亮，`↑↓` 循环高亮 + `Enter` 直达，输入法组词期间不误触
- **控制中心**：WLAN SSID、蓝牙/护眼/深色模式快捷入口、亮度与音量滑杆；弹层与 Dock 使用统一的浅色玻璃材质
- **TV / PC 统一交互**：800ms 长按对应遥控器 OK 键长按；松开保留菜单，按住直接移动则进入拖拽；方向键空间导航与鼠标 hover 使用一致动效；设置面板内的导航、开关与按钮提供可见焦点环
- **统一整理桌面**：Dock、首页文件夹卡（影视 / 常用）与拓展屏共用一种整理态，支持同区排序、跨区移动、添加与移除；跨区拖入已满的文件夹时与落点项换位（两区数量不变）；固定区域自动避免重复应用
- **高清应用图标**：`PrivateExtractIconsW` 从开始菜单快捷方式提取 **256×256 原生大图标**，托盘与 EXE 使用多尺寸 ICO
- **首页左上时间天气卡片 / 拓展页右上小玻璃时钟**：时间日期天气只在首页以卡片出现，与首页卡片 / Dock 同用 24px 圆角、26% 奶白玻璃（L1 轻玻璃）、白色描边、顶部高光与分层阴影；时间 44px、日期 / 星期 / 农历与天气（图标 + 温度 + 天气 / 城市）分组排列，按左上角壁纸亮度自动切白色或墨色文字。切到拓展页时隐藏该卡片，改为右上角（状态圆钮旁）的玻璃质感小时间（`HH:MM`，20px），同样跟随 `showTimeWeather` 开关；长按 / 右键首页卡片可「刷新天气 / 删除时间天气」，设置「恢复布局」或桌面菜单「恢复默认布局」可找回。原居中 112px 大时钟已移除
- **真实系统联动**：Windows SMTC 媒体会话（播放状态 / 歌名歌手 / 封面 / 切歌与暂停，`scripts/smtc.ps1` 常驻通道）、开始菜单扫描、应用启动（已运行的应用——例如最小化的浏览器——会先按快捷方式目标找到已有窗口并还原置前，找不到才启动新实例）、Open-Meteo 天气（IP 定位依次回退 BigDataCloud → GeoJS → ipapi.is，不再静默回退北京）、系统音量与亮度、托盘常驻、开机自启、Windows 设置快捷入口

## 截图

| 首页 | 整理模式 | 桌面空白菜单 |
| --- | --- | --- |
| ![首页](docs/screenshots/home.png) | ![整理模式](docs/screenshots/organize.png) | ![空白菜单](docs/screenshots/blank-menu.png) |

设置面板见 [settings.png](docs/screenshots/settings.png)。拖拽排序采用浮动图标与占位让位，松开自动保存。

### 音乐卡 v5（Now Playing 宽卡 · 两行常驻歌词）

| 播放（有封面，无歌词数据） | 播放（无封面） | 暂停 |
| --- | --- | --- |
| ![播放-有封面](docs/screenshots/music-playing.png) | ![播放-无封面](docs/screenshots/music-no-thumb.png) | ![暂停](docs/screenshots/music-paused.png) |

| 播放 + 常驻歌词（同步高亮） | 播放 + 常驻歌词（无时间轴静态行） | 暂停（歌词保持） |
| --- | --- | --- |
| ![歌词](docs/screenshots/music-lyrics.png) | ![静态歌词](docs/screenshots/music-lyrics-plain.png) | ![歌词暂停](docs/screenshots/music-lyrics-paused.png) |

| 启动器态（已绑定应用） | 长标题省略 | 浅色壁纸 |
| --- | --- | --- |
| ![启动器态](docs/screenshots/music-launcher.png) | ![长标题](docs/screenshots/music-long-title.png) | ![浅色壁纸](docs/screenshots/music-light-wall.png) |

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
- `Ctrl+K` 或右上角搜索按钮打开全局搜索；输入即搜，`↑↓` 选结果，Enter 执行，Esc 关闭
- 桌面空白处长按 / 右键打开桌面菜单（整理桌面 / 更换壁纸 / MateTV 设置 / 显示原桌面，有已删卡片时出现恢复项）；整理模式下拖动图标排序，Esc 或「完成」退出并保存
- 设置 →「整理桌面」是 Dock、卡片与文件夹的统一编辑入口，不再使用独立 Dock 编辑态
- 整理工具条「常驻 Dock」或 Dock 图标右键「自定义常驻 Dock」可在抽屉中勾选常驻应用，添加 / 移除即时生效
- 右上角控制中心调整亮度 / 音量并进入 Windows 网络、蓝牙等设置；历史 Dock 只保留最近 30 分钟内的应用，悬停查看打开时间，右键可「不再显示」
- PageUp / PageDown 翻页；Enter、Space 长按、ContextMenu 键（或 Shift+F10）等价于遥控器确认键 / 菜单键
- 托盘菜单：显示桌面、选择壁纸（图片/视频）、退出；`Ctrl+Alt+M` 唤出，`Ctrl+Alt+H` 最小化

配置与图标缓存位于 `%APPDATA%/mate-tv-desktop/`（`config.json`、`icon-cache-v<算法版本>/`，当前 v3；目录名与缓存文件名的 hash 都含提取算法版本，改图标链路时整体失效重建），不随仓库分发。

## 打包

```bash
npm run dist
# → dist/win-unpacked/MateTV Desktop.exe （免安装目录版，整个目录约 384 MB；直接运行，约 1 秒启动）
# → dist/MateTV-Desktop-0.1.16-win.zip （同内容的压缩包，约 163 MB；解压一次后运行，约 1 秒启动）
# → dist/MateTV-Desktop-0.1.16-setup.exe （NSIS 安装版，约 131 MB；安装一次，从开始菜单 / 桌面启动）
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

右键菜单保持精简：桌面空白 / Dock「全部应用」只出 4 项左右的桌面菜单，图标 / Dock 项 / 卡片各只留 2–4 项高频动作，排序统一交给整理模式拖拽（右键不再放左移 / 右移）；原生 `confirm()` 已全部替换为 TV 风格列表确认菜单。排序支持 Dock 常用区、首页「常用」3×3 文件夹、「影视」3×3 文件夹与拓展屏的同区排序与跨区移动。历史 Dock 不参与固定区域去重，只按最近 30 分钟内的真实打开时间独立更新，过期自动隐藏。

## 工作原理

常见资料会把这类程序描述为 WorkerW 嵌入，本项目实际采用更简单的方案：

- `main.js` 创建全屏、无边框、不透明窗口，用 `SetWindowPos(HWND_BOTTOM)` 置于普通窗口 Z 序最底，失焦自动沉底
- 不做透明合成、不做点击穿透状态机，因此桌面图标、Win+D、全屏视频都保持原生行为
- `koffi` 免编译调用 `user32.dll`；`preload.js` 通过 `contextBridge` 暴露最小 IPC 面
- 舞台按 1536×864 设计稿等比 `zoom` 适配任意分辨率与 Windows 显示缩放

## 目录结构

```
main.js  preload.js          主进程组合根 / contextBridge 安全桥
main/                        主进程有限模块（config / win32 / media / apps / system / lyrics）
renderer/                    index.html、css/、js/、fonts/（含字体许可原文）
scripts/                     运行时与构建脚本（图标生成、图标提取、系统音量）
tools/                       一次性素材加工脚本（需自备设计资产，不参与运行与打包）
assets/  build/              托盘 / 应用图标（多尺寸 ICO + PNG）
docs/screenshots/            当前版本精选截图
docs/baseline/              版本基线（冒烟矩阵、性能与代码指标、关键截图）
docs/DEVELOPMENT.md          界面还原过程、校准数据与历次重构记录
LICENSE  NOTICE.md  CONTRIBUTING.md
```

开发过程稿、日志与备份文件保留在本地但不入库，见 `.gitignore`。

## 已知限制

- 仅支持 Windows，暂为单显示器（每个屏幕各开一个窗口尚未实现）
- 首页三张卡对应 `homeLayout` 中的 music / video / folder 三项：通过统一整理模式或卡片长按 / 右键菜单管理；删除文件夹卡后栅格列数自动收拢；文件夹卡空白处点击进入对应管理抽屉
- 视频壁纸为软件解码，GPU 占用仍有优化空间
- 打包体积主要来自内置 HarmonyOS Sans 字体（3 个字重约 24 MB）

## 许可与声明

- 代码采用 **MIT** 许可，见 [LICENSE](LICENSE)
- 第三方资产（HarmonyOS Sans 字体、HarmonyOS 图标矢量、商标与免责声明）见 **[NOTICE.md](NOTICE.md)**
- 版本变更见 [CHANGELOG.md](CHANGELOG.md)
- 本项目不含任何华为官方系统文件；界面上的应用图标在用户本机运行时提取

## 参考

- 华为支持文档：[桌面介绍](https://consumer.huawei.com/cn/support/content/zh-cn16064481) · [长按 800ms 阈值](https://consumer.huawei.com/cn/support/content/zh-cn16068012) · [菜单消失说明](https://consumer.huawei.com/cn/support/content//zh-cn16068011) · [遥控器按键定义](https://consumer.huawei.com/cn/support/content/zh-cn16064473)
- 华为设计资源：[设计资源库](https://developer.huawei.com/consumer/cn/design/resource/) · [动效属性](https://developer.huawei.com/consumer/cn/doc/doccenter-ux-design/animation-attributes-0000001797117229)
- 相关项目：[Seelen UI](https://github.com/eythaann/Seelen-UI) · [Lively Wallpaper](https://github.com/rocksdanister/lively) · [Rainmeter](https://github.com/rainmeter/rainmeter)
