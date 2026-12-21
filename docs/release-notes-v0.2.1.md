# MateTV Desktop v0.2.1 发布说明

发布日期：2026-12-22

本次为 v0.2.0 之后的稳定性与体验修复版本：修复毛玻璃入场模糊延迟、资源管理器置前失败与全部应用噪音，新增跟手切页、文件夹卡重命名与冬季节气新图标。配置完全向后兼容。

## 亮点

- **新图标（冬至 · 地雷复 ䷗ · 水墨极简）**：宣纸暖米底 + 复卦六爻——初九一阳朱砂整条，其上五阴墨色两段；16–256 每尺寸独立绘制，小尺寸也清晰可辨。
- **毛玻璃模糊修复**：左右滑动切页 / 打开弹层时不再出现“整段动画无模糊、结束才补上”的问题。入场动画（`scene-in / card-in / dialog-up / dialog-pop / pop-top / menu-in / ob-in`）改为纯 `transform`，避免 `opacity < 1` 形成 backdrop root 让 `backdrop-filter` 失效。
- **HarmonyOS 风格跟手切页**：空白处横向拖动场景跟手位移、过界橡胶阻尼；松手过阈值或轻扫按方向弹性切入，否则弹簧回弹；支持指针取消 / 失焦兜底与防误触 click。
- **首页文件夹卡重命名**：长按 / 右键文件夹卡新增「重命名文件夹」，12 字上限，写入 `homeLayout.title` 即时生效。
- **全部应用清理**：扫描开始菜单 `.lnk` 时过滤卸载器、帮助手册、安装器、更新服务、许可管理器、官网与网页交易书签、目录 / 文档目标及 ` (1)` 副本；本机列表 231 → 149 项，不误伤真实应用。
- **文件资源管理器置前**：唤醒已运行窗口时跳过 `explorer.exe` 的桌面 / 任务栏 / 辅助窗等壳层窗口，只匹配真正的文件夹窗口；无可用窗口时回退正常启动新窗口。

## 其他修复与改进

- 天气卡高斯模糊底改用壁纸舞台副本 + `filter: blur`，避开 `backdrop-filter` 局部重绘亮带；视频壁纸保留回退路径。
- 拓展页面板改回 L1 清透玻璃（与首页 / Dock 同材质），移除左上页名，页头空态收起。
- 设置项自启开关保存后同步刷新设置面板与托盘勾选；网络 / 蓝牙慢查询与音量 / 亮度控制拆分 PowerShell 通道，控制中心不再被慢查询阻塞。
- 许可附加 No-Claude 条款（详见 `LICENSE` 与上一版说明）。

## 升级说明

- 配置文件 `%APPDATA%/mate-tv-desktop/config.json` 向后兼容；首页 `homeLayout` 新增的文件夹标题可原样读回，缺失字段按默认补齐。
- 已在 v0.2.0 的玻璃材质、设置界面三分类、歌词匹配开关位置保持不变。

## 源码

- 仓库：[qcmtxr/mate-tv-desktop](https://github.com/qcmtxr/mate-tv-desktop)，`main` 分支为最新源码，tag `v0.2.1` 对应本版本源码。
- 本版本源码归档：[zip](https://github.com/qcmtxr/mate-tv-desktop/archive/refs/tags/v0.2.1.zip) · [tar.gz](https://github.com/qcmtxr/mate-tv-desktop/archive/refs/tags/v0.2.1.tar.gz)。
- 构建方式：`git clone` 后 `npm ci`，再 `npm run dist`。

## 发布产物

| 文件 | 大小（字节） | SHA-256 |
| --- | --- | --- |
| `MateTV-Desktop-0.2.1-setup.exe`（NSIS 安装版） | 137,515,007 | `e3684855786a9f3cdc1d42d544e110e7032b30a58bea1aa191fd01be4d5c400b` |
| `MateTV-Desktop-0.2.1-win.zip`（免安装版） | 171,136,697 | `d6a70a7509cf2b8fd0b6b539217a23afbd3e200b64037cc4be0ce87ed68c72f1` |

- 目标平台：Windows x64；未配置代码签名证书，首次运行可能触发 SmartScreen 提示。
- 安装包为可选目录安装，带开始菜单 / 桌面快捷方式；`zip` 解压即可运行。

## 验证摘要

- `npm run check`：21 个 JS 文件语法检查通过。
- `SMOKE_SETTINGS`、`SMOKE_GLASS` 均通过（页脚 `v0.2.1`、毛玻璃全玻璃面统一材质与帧率、入场关键帧纯 transform 回归）。
- `npm run dist` 构建成功（dir / zip / nsis），产物取自该次构建；已校验 asar 内包含本次改动（跟手切页、全部应用过滤规则）。

## 已知限制与声明

- 仅支持 Windows 10/11 x64 单显示器；音乐播放态依赖系统 SMTC（Win10 1809+）。
- 第三方素材与商标权利说明见 `NOTICE.md`；本项目为个人学习性质的界面还原作品，与华为技术有限公司无任何关联、授权或背书。
