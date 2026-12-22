# 原生助手进程方案（替换常驻 PowerShell）

> 状态：已落地。源码在 `native/helper/`，构建产物 `scripts/matetv-helper.exe`（不随源码提交，`npm run build-helper` 生成）；主进程只走原生助手，旧 Windows PowerShell 5.1 链路（`smtc.ps1` / `sysinfo.ps1` 与回退开关）已删除。

## 背景与目标

v0.2.4 实测：主进程常驻 **3 个 Windows PowerShell 5.1** 子进程——`smtc.ps1` ×1（500–700ms 轮询媒体会话）与 `sysinfo.ps1` ×2（控制通道 vol/bri、网络通道 net/bt 各一条）。三者工作集合计约 **298 MB**（私有约 213 MB），占应用总工作集约 38%；空闲 CPU 很低，但内存占用与冷启动开销（PowerShell 启动、`Add-Type` 编译 C# 声明）明显。

目标：

1. 把 SMTC、音量 / 亮度、蓝牙数、WLAN 状态全部收进**单个原生助手进程** `matetv-helper.exe`，不再拉起 PowerShell；
2. 保持主进程 / 渲染层契约与现有全部冒烟断言不变，主进程自动选择新通道，异常时可一键回退；
3. 验收标准：助手工作集 `< 20 MB`；`vol` / `bri` 往返 `< 50 ms`；媒体控制不再等 500–700ms 轮询周期；退出后零残留子进程。

## 架构

```
Electron main
 ├─ main/helper.js  进程生命周期 + 行协议客户端（新增）
 ├─ media.js        SMTC 状态 / 进度 / 控制命令
 └─ system.js       网络 / 蓝牙 / 音量 / 亮度
          │  stdin / stdout（UTF-8 行协议）
          ▼
   matetv-helper.exe（单进程）
     ├─ stdin 读取线程：解析命令并分发
     ├─ media 线程：WinRT SMTC 轮询 + 控制命令（条件变量唤醒）
     ├─ control 线程：Core Audio 音量、WMI 亮度（串行）
     └─ net 线程：SetupAPI 蓝牙、WLAN API 网络状态（串行）
```

- 进程模型：`child_process.spawn('matetv-helper.exe')`，`stdio: 'pipe'`，`windowsHide: true`。
- 线程隔离：保留旧设计「慢查询不堵音量/亮度/媒体」的语义。net/bt 与 vol/bri 分属两条工作线程；媒体控制命令经条件变量立刻唤醒 media 线程，不再等轮询定时器。
- 输出串行：所有 stdout 行在同一把互斥锁内整行写出，避免 JSON 与回执交错。
- 依赖：只用系统 DLL（`ole32`、`oleaut32`、`wlanapi`、`setupapi`、`cfgmgr32`、`combase` 动态加载），不依赖 .NET、PowerShell 或 VC 运行库。
- SMTC 用 WinRT ABI 直接调用（`RoGetActivationFactory` + 接口虚表 + `IAsyncInfo` 轮询），不引入 C++/WinRT 生成头，MinGW-w64 与 MSVC 均可编译。

## 协议

行协议，UTF-8，`\n` 分隔。stdout 上两类行靠首字符区分：`{` 开头为媒体事件，`#` 开头为系统请求回执。

**主进程 → 助手（stdin）**

| 行 | 含义 |
| --- | --- |
| `toggle` / `play` / `pause` / `next` / `prev` | 媒体控制，无回执 |
| `R<id> vol` | 读主音量 → `0`–`100` 或 `null` |
| `R<id> vol! <n>` | 设主音量 → `ok` / `err` |
| `R<id> bri` | 读亮度 → `0`–`100` 或 `null` |
| `R<id> bri! <n>` | 设亮度 → `ok` / `err` |
| `R<id> bt` | 蓝牙正常设备数 → 整数或 `null` |
| `R<id> net` | `{"connected":true,"ssid":"..."}` 或 `null` |
| `quit` | 优雅退出（幂等） |

**助手 → 主进程（stdout）**

- 媒体状态（元数据变化时输出，与 `smtc.ps1` 同构）：
  `{"has":false,"pos":0,"dur":0}` 或 `{"has":true,"status":"playing","title":"…","artist":"…","album":"…","app":"…","canNext":true,"canPrev":true,"canPlayPause":true,"thumb":"data:image/…;base64,…","pos":123,"dur":456}`
- 媒体进度（≤1Hz）：`{"type":"progress","pos":123,"dur":456}`
- 旧系统不支持 SMTC：`{"has":false,"unsupported":true}`
- 系统请求回执：`#<id> <payload>`，payload 与旧 `sysinfo.ps1` 输出同构（`58`、`ok`、`err`、`null`、net 的 JSON）。

**主进程客户端（`main/helper.js`）**

- 单例管理 spawn 与重启：异常退出后 4s 重启；连续 3 次失败且期间无任何有效输出则放弃（保留旧 SMTC 的退避语义）。连续失败计数在收到任意有效行后清零。
- `request(cmd, timeout)` 带自增 id 与独立计时：超时只让该请求回 `null`，不杀助手进程（旧 `sysinfo` 通道超时会整条通道重启）。
- `command(cmd)` 写 stdin，进程不在返回 `false`；`onMediaState` / `onMediaProgress` / `onUnsupported` 供 `media.js` 订阅。
- `main/media.js` 保留现有的状态聚合、暂停进度回退保护、乐观更新与 `MEDIA_MOCK` 分支，只把「子进程 + 行解析」换成 helper 事件。

## 能力等价对照

| 能力 | 旧实现 | 原生实现 |
| --- | --- | --- |
| 音量读写 | Core Audio COM（`Add-Type` C# 声明） | 同接口 C++ 直调 `IAudioEndpointVolume` |
| 亮度读写 | WMI `root/wmi`（`Get-CimInstance` / `Invoke-CimMethod`） | 同 WMI 提供程序，`IWbemServices` COM 直调（`WmiMonitorBrightness` / `WmiMonitorBrightnessMethods.WmiSetBrightness`） |
| 蓝牙数 | `Get-PnpDevice -Class Bluetooth -Status OK` | SetupAPI 枚举 `GUID_DEVCLASS_BLUETOOTH`，`CM_Get_DevNode_Status` 正常者计数 |
| 网络 | `Get-NetAdapter -Physical` + `Get-NetConnectionProfile` | `wlanapi` 当前连接属性（`dot11Ssid` + 接口状态） |
| 媒体 | PowerShell WinRT 投影 + 500/700ms 轮询 | WinRT ABI 直调；同样的签名差分、≤1Hz 进度、封面缓存（12 条）与 6 次重试、暂停时进度保护仍留在主进程 |

## 风险与回退

- **行为漂移**：媒体侧主进程解析/保护逻辑不动，助手只产出同构行；用现有 `SMOKE_MEDIA` / `SMOKE_LYRICS` / `SMOKE_SETTINGS` / `SMOKE_WEATHER` / `SMOKE_SECURITY` 等冒烟兜底，并新增 `SMOKE_HELPER`（逐命令与 PowerShell 基线比对）。
- **WinRT 不可用**（Win10 1809 以下）：输出 `unsupported` 行，媒体线程停止轮询，系统命令仍可用，音乐卡保持启动器态。
- **缺少二进制**（源码直接 `npm start`、未构建）：`helper.available=false`，音乐卡保持启动器态，系统快捷状态请求回 `null`；先执行 `npm run build-helper` 生成助手。
- **构建**：`npm run build-helper` 调 `g++`（MinGW-w64）或 MSVC 生成 `scripts/matetv-helper.exe`；该 exe 已加入 `.gitignore`，打包前由 CI 构建，`asarUnpack` 的 `scripts/**` 已覆盖。

## 里程碑与验收

1. 方案与协议（本文档）。
2. 原型：`native/helper/*` + `scripts/build-helper.js`，独立运行可完成全部命令；与 PowerShell 基线比对各命令输出；测内存与延迟。
3. 主进程接入（自动探测 + 回退开关）与 `npm run check`、全套冒烟回归。
4. 实测内存前后对比；确认无 PowerShell 子进程残留后再发布。

## 原型实测（2026-12-23）

- 构建：`npm run build-helper`（MinGW-w64 g++ 8.1，`-O2 -fno-devirtualize`）生成 `scripts/matetv-helper.exe`（2.53 MB）。g++ 8.1 在 `-O2` 下会对纯虚 COM 接口做错误的去虚化优化，必须保留 `-fno-devirtualize`（MSVC 无此问题）。
- 系统命令与旧 `sysinfo.ps1` 基线逐项一致：`vol=0`、`bri=100`、`bt=34`、`net={"connected":true,"ssid":"6C-5G"}`；`vol! 0` / `bri! 100` 往返 `ok` 且实际生效（亮度 99 → 100 验证后恢复）。
- 实现差异：Win11 上 `WlanQueryInterface(wlan_intf_opcode_current_connection)` 返回 `ERROR_ACCESS_DENIED`（位置权限），网络状态改用 Network List Manager COM（即 `Get-NetConnectionProfile` 同源数据）；亮度写入需先 `GetMethod` 取方法签名再 `SpawnInstance`，且 `Timeout` 入参用 `VT_I4` 才能被 WMI 接受。
- 集成：`main/helper.js` 自动探测 exe；隔离 profile 启动 Electron 实测 `getMediaState()` 返回 `{"has":false,"pos":0,"dur":0}`，`getQuickState()` 返回 `{"net":{"connected":true,"ssid":"6C-5G","signal":null},"bt":true,"volume":0,"brightness":100}`，页面天气与音乐卡启动器态正常。媒体真实会话已验证：网易云暂停会话《独白》- 单依纯返回 2084 字节 JPEG 封面，`SMOKE_SMTC` 只读场景 `cover=true`、`neutral=false`；`SMOKE_MEDIA` 假数据场景全绿（并修复了真实会话污染 mock 的隔离问题）。
- 内存：助手单进程常驻工作集约 **21.2 MB**、私有内存约 **4.1 MB**（原 3 个 PowerShell 约 298 MB / 213 MB）。
