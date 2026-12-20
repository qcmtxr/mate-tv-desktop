# MateTV Desktop v0.2.0 发布说明

发布日期：2026-12-21

本次为 v0.1.17 之后的首个公开整理版本：统一奶白玻璃材质分级与可读性、重做设置界面信息架构与交互一致性、补齐发布合规文档。功能不涉及破坏性变更，旧版本配置可直接沿用。

## 亮点

- **统一玻璃材质分级（L1–L4）**：全部玻璃面共用奶白厚纱令牌（26% 起底、1px 白 .46 描边、双层 inset 高光、24px 圆角、`blur(28px) saturate(1.2)`）；按阅读密度分为轻玻璃 / 中玻璃 / 阅读玻璃 / 强玻璃；模糊统一由「毛玻璃效果」开关控制。
- **可读性**：L2–L4 面板固定墨字与语义色令牌，浅色/深色壁纸与开关模糊两种状态下文字对比稳定；分组标题与占位符对比度提升。
- **设置界面重构**：三分类「外观 / 桌面 / 系统与隐私」，移除重复页标题与副标题，说明文案精简为单行，控件列与行高统一；导航、开关、按钮补齐焦点环；遥控/键盘切页焦点落到新页首控件，鼠标点击留在标签；开关整行可点且只切换一次。
- **职责拆分**：「重置外观设置」只复位毛玻璃（关）与指针光晕（开）；「恢复首页布局」独立恢复已删卡片、时间天气与默认排列；两者都不触碰壁纸、拓展页与应用排序。
- **入口命名统一**：「MateTV 设置」统一用于空白桌面菜单、搜索、托盘与设置面板。
- **修复**：Windows 窗口唤醒改为完整进程路径匹配并以实际前台句柄校验；毛玻璃开关覆盖全部面板（含右键菜单）；拓展页高度自适应；音乐卡状态/时长/溢出回归补全；天气城市名清洗与失败重试。
- **发布合规**：应用包内随附 `LICENSE`、`NOTICE.md`、`CHANGELOG.md`；NOTICE 补充运行时外部网络服务清单（Open-Meteo、BigDataCloud、GeoJS、ipapi.is、LRCLIB、music.163.com）；`package.json` 补充仓库/主页/问题反馈地址。

## 升级说明

- 配置文件（`%APPDATA%/mate-tv-desktop/config.json`）向后兼容：0.1.x 旧配置首次启动自动清理已移除的通知字段，缺失 `homeLayout` 时按旧 `removedCards` 迁移，壁纸、拓展页、使用记录、Dock/文件夹列表原样保留。
- 「重置外观与首页」更名为「重置外观设置」，不再重置首页布局；需要恢复首页请使用「恢复首页布局」。
- 设置中的「在线歌词匹配」移至「系统与隐私」，说明明确为「联网匹配仅发送歌名、歌手、专辑、时长」。

## 源码

本项目源码同步开源（MIT 许可），无需申请即可查看、克隆与自行构建：

- 仓库：[qcmtxr/mate-tv-desktop](https://github.com/qcmtxr/mate-tv-desktop)。tag `v0.2.0` 指向提交 `58594fe`，该提交即 v0.2.0 完整源码；`main` 分支为最新源码。
- 本版本源码归档：[zip](https://github.com/qcmtxr/mate-tv-desktop/archive/refs/tags/v0.2.0.zip) · [tar.gz](https://github.com/qcmtxr/mate-tv-desktop/archive/refs/tags/v0.2.0.tar.gz)，即 Assets 列表中的 `Source code` 链接。
- 构建方式：`git clone` 后 `npm ci`，再 `npm run dist`；详见 [README 快速开始](https://github.com/qcmtxr/mate-tv-desktop#快速开始) 与 [docs/DEVELOPMENT.md](https://github.com/qcmtxr/mate-tv-desktop/blob/main/docs/DEVELOPMENT.md)。

## 发布产物

| 文件 | 大小（字节） | SHA-256 |
| --- | --- | --- |
| `MateTV-Desktop-0.2.0-setup.exe`（NSIS 安装版） | 137,160,947 | `e1e498fa03c5f4c20cec84afb4026d89b23ee457e18ff1ffa8d436d1f9041af1` |
| `MateTV-Desktop-0.2.0-win.zip`（免安装版） | 170,898,333 | `2e9353d6bf6e658ee9bd23c0134723788407af4bfb3f75de6914afba6b019c74` |

- 目标平台：Windows x64；未配置代码签名证书，首次运行可能触发 SmartScreen 提示。
- 安装包为非静默安装（可选择目录），卸载后不保留用户数据；`zip` 解压即可运行。
- 随附第三方许可：`LICENSE.electron.txt`、`LICENSES.chromium.html`（解压目录内）；应用 asar 内随附 `LICENSE`、`NOTICE.md`、`CHANGELOG.md`。

## 验证摘要

- 干净副本 `npm ci` 安装成功；Electron 二进制需按 README 使用镜像补装（本机网络无法直连 GitHub Releases）。
- 干净副本 `npm run dist` 构建成功（dir / zip / nsis），产物取自该次构建。
- 安装包静默安装到临时目录成功，安装版可启动并加载设置页；静默卸载后目录与桌面快捷方式均已清理。
- 旧版配置迁移与保存验证通过；`SMOKE_SETTINGS` 及其余冒烟均通过（详见发布验收报告）。

## 已知限制与声明

- 仅支持 Windows 10/11 x64 单显示器；音乐播放态依赖系统 SMTC（Win10 1809+），部分播放器需自行开启 SMTC。
- 第三方素材（HarmonyOS Sans 字体、由设计稿提取的 HarmonyOS 图标矢量与商标）权利与分发说明见 `NOTICE.md`；公开发布前请确认相应素材的使用范围。
- 本项目为个人学习性质的界面还原作品，与华为技术有限公司无任何关联、授权或背书。
