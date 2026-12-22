# MateTV Desktop v0.2.5 发布说明

发布日期：2026-12-23

本次完成系统与媒体链路的原生化：用单一 C++ 助手取代三个常驻 Windows PowerShell 5.1 进程，并修复 SMTC 封面读取、音乐卡恢复、窗口关闭与一组交互稳定性问题。配置完全向后兼容，不影响已有壁纸、布局与快捷方式设置。

## 亮点

- **原生助手取代 PowerShell**：新增 `native/helper/` 与主进程 `main/helper.js`，SMTC 状态 / 封面 / 进度 / 播放控制，以及音量 / 亮度 / 蓝牙 / 网络查询统一由 `matetv-helper.exe` 提供；请求带独立 id、超时与崩溃重启，`prestart` / `predist` 和 CI 均会自动构建。旧 `smtc.ps1`、`sysinfo.ps1` 与 `MATETV_LEGACY_PS` 回退开关已删除。
- **常驻内存显著下降**：本机实测原生助手工作集约 21.2 MB、私有内存约 4.1 MB；旧三个 PowerShell 进程的实测基线约为 298 MB / 213 MB（不同机器与会话会有波动）。
- **SMTC 封面恢复**：封面引用先经 `OpenReadAsync` 取得真实流，再修正 `IDataReader` 调用顺序并通过 `ReadBuffer + IBufferByteAccess` 读取字节；真实网易云会话的 JPEG 封面已能正常进入音乐卡。
- **音乐卡与窗口生命周期修复**：删除音乐卡后可正常恢复，不再因空节点中断启动；`Alt+F4` / 任务栏关闭只最小化，托盘真正退出才结束进程，不再留下僵尸进程。
- **媒体测试隔离**：`MEDIA_MOCK` 不再接收本机真实播放器状态，避免系统通道拉起助手后污染冒烟结果。

## 其它稳定性改进

- 移除渲染层从不调用的 IPC 通道，并在安全冒烟中检查 preload 不暴露契约外 API。
- 修复拓展页焦点记忆、时钟重复 DOM 写入、长按 / 横滑后的误触与弹层打开时的切页手势冲突。
- 设置页版本号改由主进程提供；补充设置开关可访问性标签与音乐卡 / 文件夹卡语义。
- CI 新增并发取消和非阻塞冒烟任务；打包与冒烟任务都会先构建原生助手。

## 验证

- `npm run check`：23/23 通过。
- 冒烟：`SMOKE_SECURITY`、`SMOKE_SETTINGS`、`SMOKE_LAYOUT`、`SMOKE_WINDOW_CLOSE` 直接通过；`SMOKE_WEATHER` 首次采样在隐藏态命中一次 GeoJS 请求，独立重跑后全部断言通过；`SMOKE_MEDIA` 播放 / 暂停 / 切歌 / 进度全部通过。
- 真实媒体：`SMOKE_SMTC` 只读场景读取网易云《独白》- 单依纯，音乐卡 `cover=true`、`neutral=false`。
- 打包级复核：`app.asar` 版本为 0.2.5，旧 PowerShell 脚本不在包内，`app.asar.unpacked/scripts/matetv-helper.exe` 存在；直接运行包内助手，音量 / 亮度 / 蓝牙 / 网络回执及 SMTC 封面均正常。

## 升级说明

- 直接覆盖安装或解压新版即可；旧配置、壁纸、图标缓存与首页布局均保留。
- 媒体能力依赖 Windows SMTC（Windows 10 1809+）；系统不支持时音乐卡保持启动器态。
- 源码运行需要 C++ 编译器构建助手，`npm start` 会尝试自动构建；打包产物已包含助手，无需另装编译器。
- 未配置代码签名，首次运行若被 SmartScreen 拦截，选「更多信息 → 仍要运行」。

## 下载与校验

| 文件 | 大小（字节） | SHA-256 |
| --- | ---: | --- |
| `MateTV-Desktop-0.2.5-setup.exe`（NSIS 安装版） | 148,245,621 | `b479efe7a79f95bdfbeecefefa4d3295ae8da4e7d2f8d581f2ed71cafafc3316` |
| `MateTV-Desktop-0.2.5-win.zip`（免安装版） | 181,993,048 | `e7d94b6778158afe5b8a81fd98bc2be9eb4931d00f24aa944497618a04e0760b` |

- 仓库：[qcmtxr/mate-tv-desktop](https://github.com/qcmtxr/mate-tv-desktop)，`main` 分支为最新源码，tag `v0.2.5` 对应本版本源码。
- 本版本源码归档：[zip](https://github.com/qcmtxr/mate-tv-desktop/archive/refs/tags/v0.2.5.zip) · [tar.gz](https://github.com/qcmtxr/mate-tv-desktop/archive/refs/tags/v0.2.5.tar.gz)。
