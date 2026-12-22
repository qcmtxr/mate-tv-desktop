# MateTV Desktop v0.2.3 发布说明

发布日期：2026-12-22

本次聚焦「全部应用」检索准确性：收紧非应用项过滤的同时补上注册表卸载表来源，并修复去重逻辑对并排多版本的误合并。配置完全向后兼容，不影响已有壁纸、布局与快捷方式设置。

## 亮点

- **不再误杀真应用**：开始菜单过滤改为以 `.lnk` 解析出的目标为准，`install/uninstall` 等名称词条加词边界；`BCUninstaller` 这类名称含 `uninstaller` 的真应用、以及元数据里带官网 URL 的真应用不再被误判为非应用。
- **注册表补漏**：新增对 `HKLM / WOW6432Node / HKCU` 卸载表子键的读取，补回只写卸载表、不建开始菜单快捷方式的应用（本机补回「照片」「HMS Core」等）。只收录解析出真实可执行目标的条目，排除驱动、运行库、补丁、卸载器、安装器引导程序与 Package Cache；`DisplayIcon` 中的 `.ico` 与启动程序分离，附带环境变量展开。
- **多版本不再被合并**：去重归一化保留版本数字，并排安装的 32/64 位程序、不同年份 IDE（如 Visual Studio 2019 / 2022）都能同时保留。
- **系统工具别名去重**：中文系统应用与 Windows 附带的英文系统快捷方式（File Explorer / Command Prompt / Control Panel / Task Manager）合并，同时保留 `Node.js command prompt` 这类共用 `cmd.exe` 但参数不同的入口。

## 验证

- `npm run check` 21/21 通过。
- 本机真实扫描与图标提取：148 项应用、148 个图标全部成功，垃圾项 / 重复路径 / 重名均为 0，相对修复前基线零误删。
- 打包级复核：`dist/win-unpacked/resources/app.asar` 内 `package.json` 版本为 `0.2.3`，`main/apps.js` 包含本次全部修复。

## 升级说明

- 直接覆盖安装或解压新版即可；旧配置、壁纸、图标缓存与首页布局均保留。
- 未配置代码签名，首次运行若被 SmartScreen 拦截，选「更多信息 → 仍要运行」。

## 下载与校验

| 文件 | 大小（字节） | SHA-256 |
| --- | ---: | --- |
| `MateTV-Desktop-0.2.3-setup.exe`（NSIS 安装版） | 147,867,790 | `8dd3e9fcf6adea6bdcfdab24522617d2948f4f2511950ad06f580d9c6ac8f926` |
| `MateTV-Desktop-0.2.3-win.zip`（免安装版） | 181,469,221 | `12d125c1032c6f6a76616cf1af0547e592815294cbd1324771ab1a8dd392862a` |

- 仓库：[qcmtxr/mate-tv-desktop](https://github.com/qcmtxr/mate-tv-desktop)，`main` 分支为最新源码，tag `v0.2.3` 对应本版本源码。
- 本版本源码归档：[zip](https://github.com/qcmtxr/mate-tv-desktop/archive/refs/tags/v0.2.3.zip) · [tar.gz](https://github.com/qcmtxr/mate-tv-desktop/archive/refs/tags/v0.2.3.tar.gz)。
