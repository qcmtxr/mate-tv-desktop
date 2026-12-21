# MateTV Desktop v0.2.2 发布说明

发布日期：2026-12-22

本次在 v0.2.1 基础上新增 5 张内置默认壁纸，并补全文件夹卡重命名后的全链路显示与布局恢复判定。配置完全向后兼容，已有用户不会丢失壁纸、布局或快捷方式设置。

## 亮点

- **5 张内置壁纸**：从「哲风壁纸」素材中精选暮色山脊 / 日照金山 / 星河山峦 / 冰川河谷 / 徽州秋色，随包分发；首次启动默认使用第一张，以后也可在「MateTV 设置 → 外观」底部缩略图带一键切换，「恢复默认」回到第一张。仍支持自定义本地图片与视频壁纸。
- **文件夹卡重命名贯通**：改名后，删除卡内快捷方式的右键菜单、添加与删除提示、已满 / 替换弹窗标题、抽屉标题、整理模式容量提示和搜索入口统一按当前名称显示，不再残留旧的「影视 / 常用」。改名后空白桌面菜单可正常出现「恢复默认布局」。
- **内置壁纸选中态同步**：选择本地壁纸或外部切换壁纸后，内置壁纸缩略图高亮随之刷新。

## 素材与许可

- 内置壁纸来自「哲风壁纸」公开资源，版权归原作者所有；仅作为应用内置桌面背景随包分发，公开商用请自行替换为已获授权素材，详见 `NOTICE.md`。
- 项目许可沿用 MIT + No-Claude 附加条款，详见 `LICENSE`。

## 升级说明

- 直接覆盖安装或解压新版即可；旧配置、壁纸、图标缓存与首页布局均保留。
- 首次启动新版会把 5 张内置壁纸复制到 `%APPDATA%/mate-tv-desktop/wallpapers/`，不会改动用户已选壁纸。
- 未配置代码签名，首次运行若被 SmartScreen 拦截，选「更多信息 → 仍要运行」。

## 下载与校验

| 文件 | 大小（字节） | SHA-256 |
| --- | ---: | --- |
| `MateTV-Desktop-0.2.2-setup.exe`（NSIS 安装版） | 147,867,160 | `c0ce645f77c1017011d66f89d1daf0edf33251f849326262fc0d5d9f3d3c4537` |
| `MateTV-Desktop-0.2.2-win.zip`（免安装版） | 181,467,685 | `ae9eec79d7c2f18288dd26a38d470f63259975d0beb3f2e1f89d1ee60e1f92ef` |

- 仓库：[qcmtxr/mate-tv-desktop](https://github.com/qcmtxr/mate-tv-desktop)，`main` 分支为最新源码，tag `v0.2.2` 对应本版本源码。
- 本版本源码归档：[zip](https://github.com/qcmtxr/mate-tv-desktop/archive/refs/tags/v0.2.2.zip) · [tar.gz](https://github.com/qcmtxr/mate-tv-desktop/archive/refs/tags/v0.2.2.tar.gz)。

## 验证

- `npm run check` 21/21 通过。
- `SMOKE_SETTINGS`、`SMOKE_GLASS`、`SMOKE_LAYOUT`、`SMOKE_EXT`、`SMOKE_WALL`、`SMOKE_GLASSWALL` 六项冒烟回归全部通过。
- 打包级复核：asar 内含内置壁纸与全部改动，隔离启动后 5 张壁纸正确复制到用户目录并可通过 `matetv-wallpaper` 协议读取。
