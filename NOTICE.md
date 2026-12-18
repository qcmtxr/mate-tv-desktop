# 第三方资产与免责声明

本项目是个人学习性质的桌面界面还原作品，**不是华为官方产品**，与华为技术有限公司及其关联公司不存在任何关联、授权或背书关系。"MateTV"、"HarmonyOS"、"HarmonyOS Sans" 等名称、商标及相应设计资产的著作权与商标权归华为所有。

## 随本项目分发的第三方资产

| 资产 | 位置 | 授权与说明 |
| --- | --- | --- |
| HarmonyOS Sans SC 字体（3 个字重 TTF） | `renderer/fonts/*.ttf` | Copyright 2021 Huawei Device Co., Ltd. 依据 **HarmonyOS Sans Fonts License Agreement** 随软件捆绑分发，协议原文见 `renderer/fonts/LICENSE.txt`。该协议允许随软件分发未修改副本、要求保留版权声明与协议，并**禁止单独分发字体**。本项目仅将字体作为界面渲染资源随附，不单独提供字体下载。 |
| HarmonyOS 图标矢量路径 | `renderer/js/hmos-icons.js` | 由 `tools/extract-hmos-icons.js` 从 HarmonyOS Icons 设计稿提取，版权归华为所有，仅用于本机界面还原演示。如需公开分发或商用，请自行替换为自有或已获授权的图标。 |
| 桌面布局 / 卡片比例 / 交互语义 | 代码注释与 `README.md` | 参考华为公开支持文档与公开资料，属事实性参考，未包含官方素材文件。 |

## 不随仓库分发的内容

- 桌面上的应用图标由程序在运行时从本机「开始菜单」快捷方式提取，缓存于用户目录 `%APPDATA%/mate-tv-desktop/icon-cache-v3/`，**不包含在本仓库中**。
- 用户壁纸、布局、最近使用记录等个人数据保存在上述用户目录，仓库中不含任何真实用户数据。
- `tools/` 下的一次性素材加工脚本需要自备设计资产才能运行，仓库不提供任何华为官方设计稿、Sketch 源文件或字体压缩包。

## 开源数据

- 繁简转换映射（`main/t2s.js`）：取自 **OpenCC** 的 `TSCharacters.txt` 与 `TSPhrases.txt`（Apache License 2.0，https://github.com/BYVoid/OpenCC ），在构建时整理为内嵌映射表；仅用于将歌词统一显示为简体中文，不含 OpenCC 程序代码。

## 开源依赖

Electron / Chromium、koffi、electron-builder 等 npm 依赖各自遵循其发布许可（见对应包的 LICENSE）；天气数据来自 Open-Meteo 免费接口（无需密钥，遵循其服务条款）。本项目代码本身采用 MIT 许可，见 `LICENSE`。

## 权利方联系

若你认为仓库中某部分资产不宜分发，请通过 Issue 告知，我们会及时移除或替换为合规素材。
