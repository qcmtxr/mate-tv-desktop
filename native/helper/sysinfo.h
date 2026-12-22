// 系统能力：音量（Core Audio）、亮度（WMI root/wmi）、蓝牙数（SetupAPI）、WLAN 状态（wlanapi）。
// 系统信息命令逐一对齐主进程期望的输出格式；每个函数只会在自己的固定工作线程里被调用。
#pragma once
#include <string>

std::string sysVolGet();
std::string sysVolSet(int v);
std::string sysBriGet();
std::string sysBriSet(int v);
std::string sysBtCount();
std::string sysNet();
