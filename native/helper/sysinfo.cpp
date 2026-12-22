#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
// 系统能力实现（Windows 原生 COM / SetupAPI / WLAN API）。
#include "common.h"
#include <initguid.h>
#include "sysinfo.h"
#include <objbase.h>
#include <rpc.h>
#include <netlistmgr.h>
#include <oleauto.h>
#include <mmdeviceapi.h>
#include <endpointvolume.h>
#include <wbemidl.h>
#include <setupapi.h>
#include <devguid.h>
#include <cfgmgr32.h>
#include <wlanapi.h>
#include <cmath>
#include <cstdlib>
#include <cstring>

namespace {

struct ComScope {
  bool ok = false;
  ComScope() {
    HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    ok = SUCCEEDED(hr);
  }
  ~ComScope() { if (ok) CoUninitialize(); }
};

template <typename T>
void safeRelease(T*& p) {
  if (p) { p->Release(); p = nullptr; }
}

// ---------- 音量（Core Audio） ----------
std::string getVolume() {
  ComScope com;
  if (!com.ok) return "null";
  IMMDeviceEnumerator* en = nullptr;
  HRESULT hr = CoCreateInstance(CLSID_MMDeviceEnumerator, nullptr, CLSCTX_ALL, IID_IMMDeviceEnumerator, (void**)&en);
  if (FAILED(hr) || !en) return "null";
  IMMDevice* dev = nullptr;
  hr = en->GetDefaultAudioEndpoint(eRender, eMultimedia, &dev);
  safeRelease(en);
  if (FAILED(hr) || !dev) return "null";
  IAudioEndpointVolume* vol = nullptr;
  hr = dev->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, (void**)&vol);
  safeRelease(dev);
  if (FAILED(hr) || !vol) return "null";
  float f = 0;
  hr = vol->GetMasterVolumeLevelScalar(&f);
  safeRelease(vol);
  if (FAILED(hr)) return "null";
  int v = (int)std::lround(f * 100.0f);
  if (v < 0) v = 0;
  if (v > 100) v = 100;
  return std::to_string(v);
}

bool setVolume(int v) {
  ComScope com;
  if (!com.ok) return false;
  if (v < 0) v = 0;
  if (v > 100) v = 100;
  IMMDeviceEnumerator* en = nullptr;
  HRESULT hr = CoCreateInstance(CLSID_MMDeviceEnumerator, nullptr, CLSCTX_ALL, IID_IMMDeviceEnumerator, (void**)&en);
  if (FAILED(hr) || !en) return false;
  IMMDevice* dev = nullptr;
  hr = en->GetDefaultAudioEndpoint(eRender, eMultimedia, &dev);
  safeRelease(en);
  if (FAILED(hr) || !dev) return false;
  IAudioEndpointVolume* vol = nullptr;
  hr = dev->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, (void**)&vol);
  safeRelease(dev);
  if (FAILED(hr) || !vol) return false;
  hr = vol->SetMasterVolumeLevelScalar(v / 100.0f, nullptr);
  safeRelease(vol);
  return SUCCEEDED(hr);
}

// ---------- 亮度（WMI root\wmi） ----------
bool wmiConnect(IWbemServices** outSvc) {
  *outSvc = nullptr;
  IWbemLocator* loc = nullptr;
  HRESULT hr = CoCreateInstance(CLSID_WbemLocator, nullptr, CLSCTX_INPROC_SERVER, IID_IWbemLocator, (void**)&loc);
  if (FAILED(hr) || !loc) return false;
  BSTR ns = SysAllocString(L"ROOT\\WMI");
  IWbemServices* svc = nullptr;
  hr = loc->ConnectServer(ns, nullptr, nullptr, nullptr, 0, nullptr, nullptr, &svc);
  SysFreeString(ns);
  safeRelease(loc);
  if (FAILED(hr) || !svc) return false;
  hr = CoSetProxyBlanket(svc, RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE, nullptr,
                         RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE, nullptr, EOAC_NONE);
  if (FAILED(hr)) { safeRelease(svc); return false; }
  *outSvc = svc;
  return true;
}

std::string getBrightness() {
  ComScope com;
  if (!com.ok) return "null";
  IWbemServices* svc = nullptr;
  if (!wmiConnect(&svc)) return "null";
  IEnumWbemClassObject* en = nullptr;
  BSTR lang = SysAllocString(L"WQL");
  BSTR query = SysAllocString(L"SELECT CurrentBrightness FROM WmiMonitorBrightness");
  HRESULT hr = svc->ExecQuery(lang, query, WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY, nullptr, &en);
  SysFreeString(lang);
  SysFreeString(query);
  if (FAILED(hr) || !en) { safeRelease(svc); return "null"; }
  std::string result = "null";
  IWbemClassObject* obj = nullptr;
  ULONG returned = 0;
  hr = en->Next(2000, 1, &obj, &returned);
  if (SUCCEEDED(hr) && returned > 0 && obj) {
    VARIANT v;
    VariantInit(&v);
    if (SUCCEEDED(obj->Get(L"CurrentBrightness", 0, &v, nullptr, nullptr))) {
      if (v.vt == VT_I4) result = std::to_string(v.lVal);
      else if (v.vt == VT_UI1) result = std::to_string((int)v.bVal);
      else if (v.vt == VT_UI4) result = std::to_string(v.ulVal);
    }
    VariantClear(&v);
  }
  safeRelease(obj);
  safeRelease(en);
  safeRelease(svc);
  return result;
}

bool setBrightness(int v) {
  ComScope com;
  if (!com.ok) return false;
  if (v < 0) v = 0;
  if (v > 100) v = 100;
  IWbemServices* svc = nullptr;
  if (!wmiConnect(&svc)) return false;
  IEnumWbemClassObject* en = nullptr;
  BSTR lang = SysAllocString(L"WQL");
  BSTR query = SysAllocString(L"SELECT * FROM WmiMonitorBrightnessMethods");
  HRESULT hr = svc->ExecQuery(lang, query, WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY, nullptr, &en);
  SysFreeString(lang);
  SysFreeString(query);
  if (FAILED(hr) || !en) { safeRelease(svc); return false; }
  IWbemClassObject* instObj = nullptr;
  ULONG returned = 0;
  hr = en->Next(2000, 1, &instObj, &returned);
  safeRelease(en);
  if (FAILED(hr) || returned == 0 || !instObj) { safeRelease(svc); return false; }
  std::wstring path;
  VARIANT pv;
  VariantInit(&pv);
  if (SUCCEEDED(instObj->Get(L"__PATH", 0, &pv, nullptr, nullptr)) && pv.vt == VT_BSTR && pv.bstrVal) {
    path = pv.bstrVal;
  }
  VariantClear(&pv);
  safeRelease(instObj);
  if (path.empty()) { safeRelease(svc); return false; }

  // 入参对象从方法所在类派发；类型与 WMI 方法签名一致：Timeout=uint32，Brightness=uint8
  BSTR clsName = SysAllocString(L"WmiMonitorBrightnessMethods");
  IWbemClassObject* cls = nullptr;
  hr = svc->GetObject(clsName, 0, nullptr, &cls, nullptr);
  SysFreeString(clsName);
  if (FAILED(hr) || !cls) { safeRelease(svc); return false; }
  IWbemClassObject* inSig = nullptr;
  hr = cls->GetMethod(L"WmiSetBrightness", 0, &inSig, nullptr);
  safeRelease(cls);
  IWbemClassObject* inParams = nullptr;
  if (SUCCEEDED(hr) && inSig) hr = inSig->SpawnInstance(0, &inParams);
  safeRelease(inSig);
  if (FAILED(hr) || !inParams) { safeRelease(svc); return false; }
  VARIANT t;
  VariantInit(&t);
  t.vt = VT_I4;
  t.lVal = 1;
  inParams->Put(L"Timeout", 0, &t, (CIMTYPE)0);
  VariantClear(&t);
  VARIANT b;
  VariantInit(&b);
  b.vt = VT_UI1;
  b.bVal = (BYTE)v;
  inParams->Put(L"Brightness", 0, &b, (CIMTYPE)0);
  VariantClear(&b);

  IWbemClassObject* outParams = nullptr;
  BSTR objPath = SysAllocString(path.c_str());
  BSTR method = SysAllocString(L"WmiSetBrightness");
  hr = svc->ExecMethod(objPath, method, 0, nullptr, inParams, &outParams, nullptr);
  SysFreeString(objPath);
  SysFreeString(method);
  safeRelease(inParams);
  safeRelease(outParams);
  safeRelease(svc);
  return SUCCEEDED(hr);
}

// ---------- 蓝牙设备数（SetupAPI） ----------
std::string btCount() {
  HDEVINFO info = SetupDiGetClassDevs(&GUID_DEVCLASS_BLUETOOTH, nullptr, nullptr, DIGCF_PRESENT);
  if (info == INVALID_HANDLE_VALUE) return "null";
  int count = 0;
  SP_DEVINFO_DATA data;
  data.cbSize = sizeof(data);
  for (DWORD i = 0; SetupDiEnumDeviceInfo(info, i, &data); ++i) {
    ULONG status = 0, problem = 0;
    if (CM_Get_DevNode_Status(&status, &problem, data.DevInst, 0) == CR_SUCCESS && problem == 0) count++;
  }
  SetupDiDestroyDeviceInfoList(info);
  return std::to_string(count);
}

// ---------- 网络（Network List Manager COM，等价 Get-NetConnectionProfile） ----------
// WLAN API 的 current_connection 在 Win11 上受位置权限限制（ERROR_ACCESS_DENIED），
// 改用系统网络列表（NLM，桌面程序无需权限）读取当前已连接网络名称（Wi-Fi 下即 SSID）。
struct IDispatchLike : IUnknown {
  virtual HRESULT GetTypeInfoCount(UINT*) = 0;
  virtual HRESULT GetTypeInfo(UINT, LCID, void**) = 0;
  virtual HRESULT GetIDsOfNames(const GUID&, LPOLESTR*, UINT, LCID, DISPID*) = 0;
  virtual HRESULT Invoke(DISPID, const GUID&, LCID, WORD, void*, void*, void**, UINT*) = 0;
};
struct INetworkLike : IDispatchLike {
  virtual HRESULT GetName(BSTR* name) = 0;
};
struct IEnumNetworksLike : IDispatchLike {
  virtual HRESULT _NewEnum(void**) = 0;
  virtual HRESULT Next(ULONG celt, INetworkLike** rgelt, ULONG* fetched) = 0;
  virtual HRESULT Skip(ULONG) = 0;
  virtual HRESULT Reset() = 0;
  virtual HRESULT Clone(void**) = 0;
};
struct INetworkListManagerLike : IDispatchLike {
  virtual HRESULT GetNetworks(NLM_ENUM_NETWORK flags, IEnumNetworksLike** out) = 0;
  virtual HRESULT GetNetwork(const GUID&, INetworkLike**) = 0;
  virtual HRESULT GetNetworkConnections(void**) = 0;
  virtual HRESULT GetNetworkConnection(const GUID&, void**) = 0;
  virtual HRESULT IsConnectedToInternet(VARIANT_BOOL*) = 0;
  virtual HRESULT IsConnected(VARIANT_BOOL*) = 0;
  virtual HRESULT GetConnectivity(NLM_CONNECTIVITY*) = 0;
};
const GUID kClsidNLM = {0xdcb00c01, 0x570f, 0x4a9b, {0x8d, 0x69, 0x19, 0x9f, 0xdb, 0xa5, 0x72, 0x3b}};
const GUID kIidNLM = {0xdcb00000, 0x570f, 0x4a9b, {0x8d, 0x69, 0x19, 0x9f, 0xdb, 0xa5, 0x72, 0x3b}};

std::string netInfo() {
  ComScope com;
  if (!com.ok) return "null";
  INetworkListManagerLike* nlm = nullptr;
  HRESULT hr = CoCreateInstance(kClsidNLM, nullptr, CLSCTX_ALL, kIidNLM, (void**)&nlm);
  if (FAILED(hr) || !nlm) return "null";
  VARIANT_BOOL connected = VARIANT_FALSE;
  hr = nlm->IsConnected(&connected);
  if (FAILED(hr)) { safeRelease(nlm); return "null"; }
  std::string ssid;
  if (connected == VARIANT_TRUE) {
    IEnumNetworksLike* en = nullptr;
    hr = nlm->GetNetworks(NLM_ENUM_NETWORK_CONNECTED, &en);
    if (SUCCEEDED(hr) && en) {
      INetworkLike* net = nullptr;
      ULONG fetched = 0;
      hr = en->Next(1, &net, &fetched);
      if (SUCCEEDED(hr) && fetched > 0 && net) {
        BSTR name = nullptr;
        if (SUCCEEDED(net->GetName(&name)) && name) {
          ssid = toUtf8(name);
          SysFreeString(name);
        }
        safeRelease(net);
      }
      safeRelease(en);
    }
  }
  safeRelease(nlm);
  bool conn = (connected == VARIANT_TRUE);
  return std::string("{\"connected\":") + (conn ? "true" : "false")
       + ",\"ssid\":" + (conn && !ssid.empty() ? jsonString(ssid) : "null") + "}";
}

}  // namespace

std::string sysVolGet() { return getVolume(); }
std::string sysVolSet(int v) { return setVolume(v) ? "ok" : "err"; }
std::string sysBriGet() { return getBrightness(); }
std::string sysBriSet(int v) { return setBrightness(v) ? "ok" : "err"; }
std::string sysBtCount() { return btCount(); }
std::string sysNet() { return netInfo(); }
