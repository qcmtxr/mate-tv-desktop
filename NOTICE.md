# 第三方资产与免责声明

本项目是个人学习性质的桌面界面还原作品，**不是华为官方产品**，与华为技术有限公司及其关联公司不存在任何关联、授权或背书关系。"MateTV"、"HarmonyOS"、"HarmonyOS Sans" 等名称、商标及相应设计资产的著作权与商标权归华为所有。

## 随本项目分发的第三方资产

| 资产 | 位置 | 授权与说明 |
| --- | --- | --- |
| HarmonyOS Sans SC 字体（3 个字重 TTF） | `renderer/fonts/*.ttf` | Copyright 2021 Huawei Device Co., Ltd. 依据 **HarmonyOS Sans Fonts License Agreement** 随软件捆绑分发，协议原文见 `renderer/fonts/LICENSE.txt`。该协议允许随软件分发未修改副本、要求保留版权声明与协议，并**禁止单独分发字体**。本项目仅将字体作为界面渲染资源随附，不单独提供字体下载。 |
| HarmonyOS 图标矢量路径 | `renderer/js/hmos-icons.js` | 由 `tools/extract-hmos-icons.js` 从 HarmonyOS Icons 设计稿提取，版权归华为所有。**本仓库与 Releases 公开分发该文件**（应用内用于界面图标渲染），未获华为授权，公开分发存在权利风险。如需合规分发或商用，请自行替换为自有或已获授权的图标。 |
| 内置壁纸（5 张 JPG） | `assets/wallpapers/*.jpg` | 来自「哲风壁纸」公开壁纸资源，由用户提供并允许随本项目使用；仅作为应用内置桌面背景，版权归原作者所有。如需公开商用请自行替换为已获授权素材。 |
| 桌面布局 / 卡片比例 / 交互语义 | 代码注释与 `README.md` | 参考华为公开支持文档与公开资料，属事实性参考，未包含官方素材文件。 |

## 不随仓库分发的内容

- 桌面上的应用图标由程序在运行时从本机「开始菜单」快捷方式提取，缓存于用户目录 `%APPDATA%/mate-tv-desktop/icon-cache-v3/`，**不包含在本仓库中**。
- 用户壁纸、布局、最近使用记录等个人数据保存在上述用户目录，仓库中不含任何真实用户数据。
- `tools/` 下的一次性素材加工脚本需要自备设计资产才能运行，仓库不提供任何华为官方设计稿、Sketch 源文件或字体压缩包。

## 开源数据

- 繁简转换映射（`main/t2s.js`）：取自 **OpenCC** 的 `TSCharacters.txt` 与 `TSPhrases.txt`（Apache License 2.0，https://github.com/BYVoid/OpenCC ），在构建时整理为内嵌映射表；仅用于将歌词统一显示为简体中文，不含 OpenCC 程序代码。

## 外部网络服务（仅运行时按需请求）

| 服务 | 用途 | 发送的数据 | 触发条件 |
| --- | --- | --- | --- |
| Open-Meteo（api.open-meteo.com） | 天气数据 | 经纬度坐标 | 首页时间天气卡片刷新（约 30 分钟一次） |
| BigDataCloud（api.bigdatacloud.net） | IP 反查城市 | 请求方出口 IP（由服务端自然获取），无其他参数 | 天气定位，依次回退 |
| GeoJS（get.geojs.io） | IP 反查城市 | 同上 | 上一路定位失败时 |
| ipapi.is（api.ipapi.is） | IP 反查城市 | 同上 | 前两路定位失败时 |
| LRCLIB（lrclib.net） | 歌词匹配（主源） | 歌名、歌手、专辑、时长 | 播放态且设置中「在线歌词匹配」开启 |
| 网易云音乐公开歌词接口（music.163.com） | 歌词匹配（LRCLIB 无结果时兜底） | 歌名、歌手（搜索词）与曲目 ID | 同上 |

以上请求均不携带账号、设备标识或使用记录。其中**歌词两类由主进程发出；天气与 IP 定位四类由渲染进程（沙箱内的 Chromium）直接发出**，域名受 `renderer/index.html` 的 CSP `connect-src` 白名单限定。关闭「在线歌词匹配」后不发起任何歌词请求；删除「时间天气」卡片后不发起天气与定位请求。各服务的可用性与数据政策由对应运营方控制，本项目不对其作任何担保。

## 开源依赖

Electron / Chromium、koffi、electron-builder 等 npm 依赖各自遵循其发布许可（见对应包的 LICENSE；打包产物内随附 `LICENSE.electron.txt` 与 `LICENSES.chromium.html`，应用 asar 内随附本项目 `LICENSE` 与 `NOTICE.md`）。本项目代码基于 MIT 许可并附加 No-Claude 限制条款（禁止 Anthropic / Claude 使用），见 `LICENSE`。

## 权利方联系

若你认为仓库中某部分资产不宜分发，请通过 Issue 告知，我们会及时移除或替换为合规素材。
