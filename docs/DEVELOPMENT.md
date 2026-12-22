# 开发记录（2026-12-08 ~ 12-10）

> 本文件保留界面还原过程中的校准数据、设计资产规格与历次重构说明，供追溯参考。
> 目录结构与脚本路径以当时状态为准；**当前结构请以根目录 [README.md](../README.md) 为准**。
> 文中设计稿、字体包均为本地自备素材，不随仓库分发，见 [NOTICE.md](../NOTICE.md)。

---

# MateTV Desktop（历史说明）

仿华为 MateTV 智慧屏桌面的 Windows 桌面美化程序。
把卡片式 Launcher（壁纸 + 时钟 + 天气 + 应用卡片 + Dock）嵌入到桌面壁纸层，
位于桌面图标**背后**，不影响任何正常操作 —— 与 Wallpaper Engine / Lively Wallpaper 同原理。

## 已实现的 MateTV 签名特征（依据官方支持文档/评测确认项）

- **鸿蒙追光桌面骨架**：顶部状态栏（大时钟/天气/状态图标）+ 卡片网格 + 屏幕指示条 + 底部快捷操作栏
- **多屏横向翻页**：观影屏 / 生活屏 / 游戏屏，指示条 + PageUp/PageDown 切换
- **快捷操作栏双区**：左=常用应用，右=最近打开（自动更新、持久化）
- **大文件夹**：2×2 迷你图标预览，不展开直接点按打开成员应用
- **趣味扭蛋机**：点击随机电影海报卡片
- **追光光标**：暖白光晕平滑跟随指针；卡片表面追光高光随指针移动
- **悬浮卡片 3D 视差**：指针位置驱动 perspective 倾斜（陀螺仪视差的桌面等价实现）
- **真实应用图标**：PowerShell 从开始菜单快捷方式提取，PNG 缓存
- 焦点态：白色描边 + 暖白外发光（鸿蒙家族深色规范）；指示条强调色鸿蒙蓝 #0A59F7

> 像素级参数（行列数/色值/字号）无公开文字来源，按鸿蒙家族规范估值实现；
> 如需像素级校准，参考 MateTV 实机截图/视频帧逐帧比对。

## 实机校准记录（2026-12-08）

基准素材：用户提供的卖场实机照片 4 张（2026-12 版桌面）+ IT之家图赏原图 15 张（`<自备素材目录>/`）。
据此校准：生活屏六卡组合（智慧家庭/影视海报墙/小艺建议音乐行/应用3×3大文件夹/全部应用白圆/媒体库设备行）、
大时钟+农历日期线（农历算法经 2025/2026 春节、中秋、端午、七夕及在线历法源验证）、
右上裸状态图标+纯文本天气、纯文字屏幕指示条、圆角矩形玻璃 Dock、紫调雪山月亮默认壁纸、白点追光光标。
官方渲染图（mate-4）佐证：Dock 双组细分隔线、卡片大圆角、图标 squircle。

## 设置面板与字体

- 齿轮按钮打开设置面板：壁纸选择/恢复默认（带缩略图）、毛玻璃高斯模糊开关、追光光标开关、
  默认屏幕、开机自启、显示原桌面；托盘菜单同步联动
- 高斯模糊限定中小面积层（Dock/抽屉/文件夹/设置面板），全屏遮罩不做模糊（合成风险控域）；
  托盘/设置可一键关闭，渲染进程 unresponsive 自动 reload 兜底
- 字体：内置官方 HarmonyOS Sans SC（Thin/Light/Regular/Medium/Bold，@font-face 按字重映射），
  与 MateTV 同字形；exe 因此约 135MB
- 架构：单窗口 launcher（不透明、普通 Z 序最底、失焦沉底），无透明合成/无穿透状态机/无 WorkerW 嵌入；
  1536×864 DIP 设计舞台等比缩放适配任意分辨率/缩放（用户基准 1920×1080@125%），任务栏高度自动避让

## 技术栈

- **Electron**：窗口宿主 + Web 渲染（卡片 UI / 毛玻璃 / 动效用 CSS 实现）
- **koffi**：免编译的 Win32 FFI，调用 `user32.dll` 完成壁纸层嵌入
- **Open-Meteo**：免费天气 API（无需 key）

## 核心原理：WorkerW 嵌入

```
1. FindWindow("Progman")                      找到桌面管理器
2. SendMessageTimeout(Progman, 0x052C, ...)   通知它生成壁纸承载窗口
3. EnumWindows → 找到挂 SHELLDLL_DefView 的窗口
   → 取其后的 WorkerW 兄弟窗口（即壁纸层）
4. SetParent(本程序窗口, WorkerW)              嵌入
```

效果：Win+D 不消失、全屏应用自动覆盖、桌面图标仍在本程序之上可正常点击。

## 目录结构

```
main.js              主进程：WorkerW 嵌入 / 托盘 / IPC / 应用扫描
preload.js           contextBridge 安全桥
renderer/
  index.html         桌面 UI
  css/style.css      MateTV 风格样式
  js/data.js         时钟 / 天气 / 应用 / 壁纸数据层
  js/app.js          UI 组装与交互
scripts/gen-icon.js  托盘图标生成（无外部依赖）
assets/tray.png      托盘图标
```

## 运行

```bash
npm install        # 已装好；Electron 二进制走 npmmirror：
                   # ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js
npm start          # 启动，托盘常驻
```

- 托盘菜单：显示桌面 / 选择壁纸（支持 jpg/png/webp/gif/mp4/webm）/ 退出
- 配置保存在 `%APPDATA%/mate-tv-desktop/config.json`

## 参考项目

- [Seelen UI](https://github.com/eythaann/Seelen-UI) — Tauri 系 Windows 桌面美化套件
- [Lively Wallpaper](https://github.com/rocksdanister/lively) — WorkerW 嵌入的完整 C# 实现
- [Rainmeter](https://github.com/rainmeter/rainmeter) — 桌面组件系统

## 后续路线

- [ ] 多显示器支持（每个屏幕一个嵌入窗口）
- [ ] 开机自启（注册表 Run 键）
- [ ] 视频壁纸硬解 / GPU 占用优化
- [ ] 键盘/遥控器式焦点导航（方向键 + 卡片发光描边）
- [ ] 主题系统（卡片配色 / 圆角 / 布局可配置）
- [ ] 打包安装程序（electron-builder / NSIS）
## 融合官方设计资产（2026-12-09）

素材：用户提供的 `HarmonyOS 2 Service Widget library.sketch`（解包于 `<自备素材目录>/sketch\`）
与 `HarmonyOS Sans` 官方字体包。

从 sketch JSON 实测提取的规格：
- 组件尺寸：150×150（1:1）、316×150（2.107:1）、316×348（4×4）、336×56（条）
- 内部网格间距 = 单元 × 10.7%（150 单元 → 16 间距）
- 字阶：标题 HarmonyHeiTi-Medium 16/20/24，正文 12/14（映射到本机 Semibold/Medium/Regular）
- 卡面白色系（与白玻璃主题一致）

融合落地：
- 首页宽卡 502×238（2.107:1）、方卡 238×238（1:1）
- 大文件夹内部 52px 图标 + 6px 间距（10.7%）、24px 内边距
- 字体以用户官方包为准（Thin/Light/Regular/Medium/Semibold/Bold/Black + LICENSE），
  600 字重映射 Semibold；融合脚本 `tools/fuse-assets.js`

## 融合 Vision / Connect / Icons 库（2026-12-09）

素材：`HarmonyOS 2 Vision Component Library.sketch`（TV 组件）、`HarmonyOS Connect 带屏设备控件参考.sketch`、
`HarmonyOSIcons.sketch`（674 个官方图标符号），解包于 `<自备素材目录>/{vision,connect,icons}\`。

Vision 实测规格 → 落地：
- Page Indicator：玻璃胶囊容器（84×20 r10 白20%）+ 6px 圆点 + 12×6 激活条 r3 → `#scene-pill`
- ToolBar：高 96、单组 ≤6 项 → Dock min-height 102、常用组 5 应用+全部应用=6（2026-12-17 放宽为 6 应用+全部应用=7）
- AppBar：高 60 → 状态栏 64、圆钮 44
- focus 蓝 #266EFB → `--accent`
- fp 字阶（12/14/16/18/20/30/36/40/48/60，medium/regular，normal/focus 双态）→ 字重映射参照

Icons 库 → `tools/extract-hmos-icons.js`：sketch path points 为 0–1 归一化坐标，
换算 = unit × 自身帧 + 累加父组偏移 → SVG cubic bezier；提取 search/wlan/settings/message/play/
appstore/close/add/folder 九枚为 `renderer/js/hmos-icons.js`（currentColor 单色），
替换状态栏/播放键/关闭键/全部应用/添加键的手绘图形。

## 系统重构（2026-12-09，令牌驱动）

应"按照资料包全部参考重构"要求，CSS 从千行覆盖层 spaghetti 重写为单一令牌源
（旧版备份 `style.css.bak`）：
- 令牌层：Vision fp 字阶×1.0667、圆角族（row12/photo16/icon14/16/card24/pill）、
  玻璃族（用户偏好透明白 .35/.45/.2 + 灰文件夹 .4 + 深圆钮 .55）、墨/纸双文字色、
  accent #266EFB（Vision focus）、switch-on #0A59F7（Connect）、焦点环 1.5px 白+光晕（Vision 实测）
- 组件层逐一对齐：AppBar64 / ToolBar102≤6 / PageIndicator 胶囊 / Dialog24 /
  SearchBar pill / List 行 r12 / Connect Switch / Toast 胶囊（新增组件，复制/删除/添加反馈）
- 官方图标扩至 14 枚；抽屉搜索框内嵌官方 search 矢量
- 修复：时钟每秒重渲染 innerHTML 导致天气被重置 → date-line 改静态骨架只更新文本节点

## 融合 智慧屏.sketch / AppIcon Design / .pix（2026-12-09 续）

- 智慧屏库基准 1280×720（×1.2 到 1536 舞台）：Swiper 点 10/16×10 → 12/19×12 无胶囊；
  Toast #2e3033@90% 高 77 字 fp24；Dialog-TV 宽 460→552 内边距 38；List 单行 64→77；
  Button 54→65 胶囊；Search 54→65 胶囊图标 26；Switch 48×26→58×31 knob 26 OFF #e5e5e5
- AppIcon 库：keyline 网格实测 方 72.7% / 圆 82.4%；官方图标形状 = 方∩圆（booleanOperation 佐证），
  初版误用方∩圆（角弧过浅呈八边形，用户指出不合格）→ 修正为超椭圆 n=4（128 段 clipPath，objectBoundingBox）作用于全部应用图标 → 连续曲率 squircle
- .pix 为 Pixso zip 导出（PNG 资源含 keyline 网格/QR/Logo），已解包索引于 refs/appicon-pix
- 材质仍遵循用户偏好（透明毛玻璃）；库提供几何/字阶/形状，实机照片提供首页排版与状态栏比例

## 设置重构与 AI 移除（2026-12-09 续）

- 桌面设置重组为 外观/桌面/系统 三组，开关带描述行；新增系统设置入口（Windows/网络/蓝牙）
  与"重置外观与行为"（保留壁纸与拓展页）；面板超高滚动
- AI 助手全链路移除：ai-pop2 弹框、控制中心 AI 快捷操作、Agent 识别/设置项/提示词复制逻辑；
  消息钮语义归位通知中心（此前已重构）
- 修复：AI 弹框删除切片误删控制中心/通知中心弹层（夹在同区间）→ 补回并加启动数据自检

## 全局 TV 交互体系（2026-12-10）

依据华为官方支持文档重新定标「MateTV = 长按确认键拖动整理桌面」：

- [华为智慧屏桌面介绍](https://consumer.huawei.com/cn/support/content/zh-cn16064481)：在应用图标长按遥控器确认键后拖动到任意位置松开 = 整理桌面；桌面空白处长按确认键 = 进入编辑页面（卡片 / 壁纸入口）
- [MateTV 系列长按不容易拖拽](https://consumer.huawei.com/cn/support/content/zh-cn16068012)：需长按 OK 键**超过 800ms** 才触发拖拽
- [长按控件后菜单消失](https://consumer.huawei.com/cn/support/content//zh-cn16068011)：出现选择菜单后须松开 OK 键；按住不放直接移动会触发拖拽使菜单消失
- [灵犀指向遥控 2](https://consumer.huawei.com/cn/support/content/zh-cn16064473)：确认键短按=选择、长按=编辑菜单，菜单键长按=控制中心

### 交互矩阵

| 输入 | 非整理态 | 整理态 |
| --- | --- | --- |
| 短按 / 单击 | 打开应用或卡片 | 选中（弹 TV 列表菜单，不启动应用） |
| 按住 800ms | 进整理模式 + 弹编辑菜单（800ms 进度环） | — |
| 按住不松直接移动 | 菜单消失 → 进入拖拽排序（官方语义） | 按下即拖（iOS 式） |
| 松开按键 | 菜单保留（OK 键松开语义） | 图标落位并保存 |
| 右键图标 | 该项 TV 列表菜单 | 同左 |
| 右键 / 长按桌面空白 | 桌面菜单 / 编辑页面工具条 | 完成整理 |
| Esc / 返回键 / 完成 | 关闭当前弹层 | 退出整理并保存 |
| Enter、Space 长按、ContextMenu 键 | 遥控器确认键 / 菜单键等价 | 同左 |

### 落地要点

- 单一 TV 交互内核：全局事件委托（pointerdown/move/up、contextmenu、keydown 捕获阶段），DOM 重建后无需重新绑定；长按阈值 800ms、位移 >10px 取消；长按后抑制紧随的 click，避免「弹菜单又启动应用」
- 原生 `confirm()` 全部移除：重置外观、删除拓展页改为 TV 风格列表确认菜单（默认焦点落在「取消」，方向键上下 + 确认键执行 + Esc/← 返回）
- 右键菜单精简原则：不给每个菜单自动追加「整理桌面」尾项（整理统一走空白桌面菜单 / 整理工具条），卡片 / Dock / 拓展页菜单不提供左移右移与恢复卡片等重复入口；桌面空白菜单只保留整理桌面 / 更换壁纸 / MateTV 设置 / 显示原桌面（+ 有已删卡片时的恢复项），标题与说明只在确认类菜单出现
- 整理模式：全桌面图标抖动 + 编辑页面工具条（卡片 / 壁纸 / 完成）；ghost 浮起拖拽 + 虚线占位 + 实时让位，支持 Dock 常用区 / 首页 3×3 文件夹 / 拓展屏 / 影视宽卡的同区排序与跨区移动，顺序落到 `dockApps` / `folderApps` / `pages` / `videoApps`；「最近使用」为时间序只读区，允许拖出到其它区域
- 舞台 `zoom` 修正：ghost 提到 body 层、占位符尺寸反缩放，避免 1920×1080@125% 下 fixed 坐标二次缩放
- 菜单改为 90% 白底 + 弱模糊（小面积层仍保留清透偏好），亮壁纸上文字清晰；全局屏蔽 Chromium 原生右键菜单
- 上下文菜单挂到缩放舞台 `#ui` 内（坐标按舞台 `--s` 反算、最大高度按舞台视口写入），字号/圆角/宽度随 UI 等比缩放；右键目标显式作为焦点归还对象，空白右键不继承旧焦点；悬停同步键盘索引与焦点，支持 `disabled` 项（键盘导航自动跳过）；窗口缩放时收起菜单
- 搜索面板内部精简（外部五枚状态栏按钮不动）：去掉输入框内 `Ctrl K` 提示、底部快捷键栏与空态推荐 chips；空查询只渲染一行 4 个 `.search-quick` 快捷入口；结果收敛为「应用 / 功能 / 页面」三组单行列表（应用 6 / 功能 6 / 页面 4 上限），去掉行内副标题与 hover 箭头；常用系统快捷（Windows 设置 / 网络 / 蓝牙 / 夜间光）保留在搜索动作索引里，搜到关键词即可直达，只精简排版不砍常用入口；输入同步重绘（去掉 80ms 防抖，避免 Enter 命中旧结果）；键盘由焦点引擎空间跳转改为输入框保持焦点、`.is-active` 循环高亮 + Enter 执行，`isComposing`/229 期间放行给输入法；面板底色提至 96% 白并加边框，避免时钟穿透影响可读性
- 输入框右键编辑菜单（`input[type=text/search/...]` / `textarea` / `contenteditable`）：剪切 / 复制 / 粘贴 / 全选，按选区与只读态置灰，`keepFocus` 保持输入焦点与选区；执行经 preload `editAction` → 主进程 `webContents.cut/copy/paste/selectAll`，粘贴后仍停在原输入框
- 回归自检：`env -u ELECTRON_RUN_AS_NODE SMOKE_TEST=1 SMOKE_ORGANIZE=1 electron .`（Windows 下用 `node_modules/electron/dist/electron.exe`），产出 `preview-organize.png`、`preview-organize-drag.png`、`preview-blankmenu.png`；日志校验 800ms 长按进整理、拖拽后 Dock 顺序变化、空白菜单出现，退出前自动还原测试前的布局配置
- 右键菜单回归：`SMOKE_TEST=1 SMOKE_MENU=1`（建议配 `SMOKE_NO_MEDIA=1` 与独立 `SMOKE_USERDATA`）校验菜单父节点为 `#ui`、位置不越界、空白菜单 Esc 关闭后焦点落回 body、Dock 全部应用菜单项、输入框编辑菜单禁用态与复制→粘贴闭环（产出 `preview-menu-*.png`）
- 搜索面板回归：`SMOKE_TEST=1 SMOKE_SEARCH=1` 校验 4 快捷入口与旧 chrome 清除、单行分组结果与 ↑↓ 循环高亮、空态无 chips、输入法组词 Enter 放行 / 结束后 Enter 直达「MateTV 设置」打开设置面板、快捷入口点击与 Esc 清空复位（产出 `preview-search-*.png`）
- 设置面板回归：`SMOKE_TEST=1 SMOKE_SETTINGS=1`（建议配 `SMOKE_NO_MEDIA=1` 与独立 `SMOKE_USERDATA`）校验三分类「外观 / 桌面 / 系统与隐私」行数 3 / 4 / 4、页头页副标题已移除、15 个原控件 ID 全部保留、页脚 `v0.2.2` 单行；三页标签与说明均单行且末行不落孤字、不溢出、控件列 `min-width: 240px`、同文案行数行高差 ≤2px；真实鼠标逐一点击开关本体 / 文字 / 说明区域各只翻转一次且配置跟随；导航方向键焦点环、键盘确认后焦点落新页首控件且带 `--accent` 焦点环、开关焦点环有效；重置只复位毛玻璃（关）与光晕（开）、保留壁纸 / 拓展页 / 首页布局与已删卡片记录，随后「恢复首页布局」独立找回默认布局与时间天气且不影响外观开关
- 拓展页回归：`SMOKE_TEST=1 SMOKE_EXT=1`（建议配 `SMOKE_NO_MEDIA=1` 与独立 `SMOKE_USERDATA`：会在末尾新建一个拓展页并添加 26 个应用）校验面板高度随行数自适应（空态 356：页名已删、添加键隐藏时页头整行收起；14 个应用 308 / 24 个 414 / 26 个封顶 420 且内部滚动）、清透模式下不带 backdrop blur（模糊归毛玻璃开关，见下条）、8 列 64px 图标与面板垂直居中（产出 `preview-ext-empty/14/24/26.png`）
- 毛玻璃开关回归：`SMOKE_TEST=1 SMOKE_GLASS=1` 切换 `glass` 设置三次（清透 → 磨砂 → 清透）：校验 body 类 `glass-blur`、清透时 15 个玻璃面全部 `backdrop-filter: none`、开启时全部统一 `blur(28px) saturate(1.2)`、材质参数处处一致（底 `rgba(250,250,248,.26)` + 1px `rgba(255,255,255,.46)` 描边 + `0 12px 32px rgba(24,26,34,.20)` 阴影 + `inset 0 1px 0 rgba(255,255,255,.55)` 与 `inset 0 -1px 0 rgba(30,30,36,.08)` 双层高光；控制中心/设置两面按 A 方案可读性例外固定 `rgba(250,250,248,.48)` 底）、圆角按形状分档（矩形卡 24px / 圆钮 50% / 胶囊 999px）、关闭后全部复原，并测 60 帧帧率确认毛玻璃不掉帧；另校验 7 个玻璃面入场关键帧（`scene-in / card-in / dialog-up / dialog-pop / pop-top / menu-in / ob-in`）只动 transform、不含 opacity（否则入场期间 backdrop-filter 失效、模糊延迟出现）（产出 `preview-glass-clear/blur.png`）
- 多壁纸玻璃回归：`SMOKE_TEST=1 SMOKE_GLASSWALL=1`（建议配独立 `SMOKE_USERDATA`）用自带的红 / 绿森林 / 白 / 黑四张合成壁纸走真实壁纸链路（`config.wallpaper` → `matetv-wallpaper://` 协议 → 渲染层重挂壁纸并重采亮度）：校验各壁纸下玻璃材质完全一致（不随壁纸漂移）、白壁纸自动触发 `body.wall-light` 且文字切墨色、红/绿/黑壁纸不误触发、开关开合各自 `blur(28px)` / `none`（产出 `preview-glasswall-<壁纸>-<状态>.png`；加 `SMOKE_GLASS_OLD=1` 会注入旧白色玻璃材质，额外产出「改造前」对照组）
- 文件夹拖拽回归：`SMOKE_TEST=1 SMOKE_FOLDERDRAG=1`（需配置含常用 9 项 + 影视 1 项，建议独立 `SMOKE_USERDATA`）覆盖同区拖出再拖回不放大、影视项拖回不污染常用、已满目标换位、有空位跨区移动；结束后还原 `folderApps` / `videoApps`
- 安全自检：`SMOKE_TEST=1 SMOKE_SECURITY=1`（建议配独立 `SMOKE_USERDATA`）校验 IPC 来源与参数边界、窗口导航与 preload 订阅生命周期：非扫描路径与非法协议一律拒绝且不调用 shell（自检期间桩掉 `shell.openPath/openExternal`，放行与拒绝都能观测但不真的启动程序）、扫描内 `.lnk` 与 `ms-settings:` 正常放行、`window.open` 不产生新窗口、非法 settings/pages/通知/使用记录/音量亮度被忽略且不污染 `config.json`、preload API 面完整且退订后不再回调
- 天气请求回归：`SMOKE_TEST=1 SMOKE_WEATHER=1`（建议配独立 `SMOKE_USERDATA` 与 `SMOKE_NO_MEDIA=1`）用 `webRequest.onBeforeRequest` 统计渲染层对 4 个天气域名（open-meteo / bigdatacloud / geojs / ipapi.is）的出站请求发起次数：时间天气卡片被删除（`showTimeWeather=false`）时零请求、卡片可见时仍有定位与天气请求；另走真实交互路径——长按卡片菜单「删除时间天气」后卡片隐藏且停手，桌面空白菜单「恢复默认布局」后卡片回来并重新联网，菜单「刷新天气」仍能手动触发一次请求（截图落在 `SMOKE_USERDATA` 目录，不写仓库根）

## 音乐卡按 Service Widget 2×2 模板复核（2026-12-16）

素材实测：`HarmonyOS Service Widget library.sketch` 2×2 模板 140×140 / 圆角 24 / 安全区 12（×1.7 ≈ 238 卡的 20）；示例 `2*2 card+image_*` 底部蒙版矩形 y=70、高 70（50%），`#000000` 0→60%；`2*2 card_grid 1` 单图位 80×80；`Button/image button/big40` 40×40 + 24×24 图标，`small32` 32×32 + 18×18 图标；字阶 18fp/Bold、14fp/Medium、12fp、10fp。

据此调整音乐卡：
- 底部 scrim：`height 50%` + `rgba(0,0,0,0) → rgba(0,0,0,.6)`（此前 62%/.45）；`body.wall-light` 下所有 `.home-square` 统一关闭暗角
- 标题 `.music-head` 字重 600 → 700（18fp/Bold）
- 主体尺寸：专辑封面/音符封面统一 112×112 圆角 20（占卡宽 47%，与封面态同尺寸避免切歌/播放态跳动）；已绑定应用图标 72 → 80（模板单图位 80/140）；主体垂直居中于「标题底 → 底部操作行顶」内容区（top 46.5%）
- 切歌键取 small32：32×32 圆钮 + 18×18 图标；播放键维持 big40（40×40 + 24 图标）
- 状态 pill 底色 `rgba(14,16,22,.42)` → `.6` + 顶部内高光，保证亮壁纸上 12fp 白字对比；会话 `canPlayPause=false` 时按钮 `disabled` 且命令层拦截；封面 data URL 加载失败回退应用图标/音符封面；按压 `:active` 缩放反馈
- SMTC 缩略图在 PS 5.1 返回不可投影的 `__ComObject`：需反射调用 `WindowsRuntimeStreamExtensions.AsStreamForRead(IInputStream)` 读流（直接 `$stream.Size`/`GetInputStreamAt` 均失败，导致真实播放器封面一直为 null）；已在真实网易云音乐会话上取到 5.4KB JPEG 封面
- `SMOKE_USERDATA=<dir>` 让自检使用独立 userData，不抢占单实例锁、不读写真实配置；`SMOKE_NO_MEDIA=1` 可屏蔽 SMTC 工作进程测试启动器态；`SMOKE_SMTC_READONLY=1` 只读观察真实会话，不向播放器发送切歌/暂停命令
- 浅色壁纸（`body.wall-light`）实测：音乐卡与最近使用卡 `::after` 均为 `content: none`，文字切 ink、状态 pill 仍深底白字、切歌/播放圆钮切浅壁纸半透明底；会话选择优先“当前会话且正在播放”，其次任意播放中会话，再回退暂停/切换中
- 遥控器焦点：`.hs-play.tv-focus` 与鼠标 hover 同样式（放大 + 深底），不显示蓝色焦点环
- 通用播放器兼容（不绑定特定品牌）：
  - 自动匹配词表扩至桌面/商店/本地播放器（网易云、QQ/酷狗/酷我/咪咕/汽水/千千/喜马拉雅、Spotify、Apple Music、iTunes、YouTube Music、Tidal、Amazon Music、Deezer、SoundCloud、MusicBee、foobar2000、AIMP、Winamp、Clementine、Strawberry、VLC、Media Player、Groove、Zune、通用 Music），匹配仍为名称子串、最长 4 个候选取首个
  - 播放态无封面一律显示中性音符封面（不再拿已绑定的无关音乐应用图标）；无歌名/无歌手时显示「正在播放」
  - 乐观切换回执校验：点击播放/暂停后 1.3s 内未收到真实状态推送，则读取主进程最新媒体状态回滚图标，兼容接受命令却不刷新/不支持切换的播放器；`SMOKE_MEDIA_IGNORE_ONCE=1` 可模拟忽略命令回归（先「已暂停」再回「播放中」）
  - 命令回退：`IsPlayPauseToggleEnabled=false` 时按当前状态调用 `TryPauseAsync/TryPlayAsync`；控制位读取与每轮轮询均有 try/catch，单个异常会话不会杀死工作进程
  - Win10 <1809 无 `Windows.Media.Control` 时脚本输出 `{"has":false,"unsupported":true}` 后退出，主进程不再循环重启，卡片保持启动器态；封面识别补 BMP
  - `SMOKE_MEDIA_NO_THUMB=1` 用 `chrome.exe` 假会话（无封面/无歌手）验证中性封面与通用文案
