// Minimal WinRT ABI declarations for SMTC (Windows.Media.Control).
#pragma once
#include "common.h"
#include <string>
#include <chrono>

namespace smtc_abi {

struct Api {
  HMODULE dll = nullptr;
  HRESULT (WINAPI *RoInitialize)(int) = nullptr;
  HRESULT (WINAPI *RoGetActivationFactory)(void*, const GUID&, void**) = nullptr;
  HRESULT (WINAPI *WindowsCreateString)(const wchar_t*, unsigned int, void**) = nullptr;
  HRESULT (WINAPI *WindowsDeleteString)(void*) = nullptr;
  const wchar_t* (WINAPI *WindowsGetStringRawBuffer)(void*, unsigned int*) = nullptr;
  bool ok = false;
  bool load() {
    if (ok) return true;
    dll = LoadLibraryA("combase.dll");
    if (!dll) return false;
    RoInitialize = (decltype(RoInitialize))GetProcAddress(dll, "RoInitialize");
    RoGetActivationFactory = (decltype(RoGetActivationFactory))GetProcAddress(dll, "RoGetActivationFactory");
    WindowsCreateString = (decltype(WindowsCreateString))GetProcAddress(dll, "WindowsCreateString");
    WindowsDeleteString = (decltype(WindowsDeleteString))GetProcAddress(dll, "WindowsDeleteString");
    WindowsGetStringRawBuffer = (decltype(WindowsGetStringRawBuffer))GetProcAddress(dll, "WindowsGetStringRawBuffer");
    ok = RoGetActivationFactory && WindowsCreateString && WindowsDeleteString && WindowsGetStringRawBuffer;
    return ok;
  }
};

inline Api& api() {
  static Api a;
  return a;
}

inline bool guidOf(const char* s, GUID& g) {
  wchar_t w[64];
  int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, w, 64);
  if (n <= 0) return false;
  return SUCCEEDED(CLSIDFromString(w, &g));
}

struct Guids {
  GUID asyncInfo, statics, manager, session, mediaProps, controls, playbackInfo, timeline, inputStream, readerFactory, randomAccessStream, randomAccessStreamRef, buffer, bufferByteAccess;
  bool ok = false;
  bool init() {
    if (ok) return true;
    ok = guidOf("{00000036-0000-0000-C000-000000000046}", asyncInfo)
      && guidOf("{2050c4ee-11a0-57de-aed7-c97c70338245}", statics)
      && guidOf("{cace8eac-e86e-504a-ab31-5ff8ff1bce49}", manager)
      && guidOf("{7148c835-9b14-5ae2-ab85-dc9b1c14e1a8}", session)
      && guidOf("{68856cf6-adb4-54b2-ac16-05837907acb6}", mediaProps)
      && guidOf("{6501a3e6-bc7a-503a-bb1b-68f158f3fb03}", controls)
      && guidOf("{94b4b6cf-e8ba-51ad-87a7-c10ade106127}", playbackInfo)
      && guidOf("{ede34136-6f25-588d-8ecf-eb5b6735aaa5}", timeline)
      && guidOf("{905a0fe2-bc53-11df-8c49-001e4fc686da}", inputStream)
      && guidOf("{d7527847-57da-4e15-914c-06806699a098}", readerFactory)
      && guidOf("{905a0fe1-bc53-11df-8c49-001e4fc686da}", randomAccessStream)
      && guidOf("{33ee3134-1dd6-4e3a-8067-d1c162e8642b}", randomAccessStreamRef)
      && guidOf("{905a0fe0-bc53-11df-8c49-001e4fc686da}", buffer)
      && guidOf("{905a0fef-bc53-11df-8c49-001e4fc686da}", bufferByteAccess);
    return ok;
  }
};

inline Guids& guids() {
  static Guids g;
  return g;
}

struct IInspectableLike : IUnknown {
  virtual HRESULT GetIids(ULONG*, GUID**) = 0;
  virtual HRESULT GetRuntimeClassName(void**) = 0;
  virtual HRESULT GetTrustLevel(int*) = 0;
};

inline HRESULT qI(void* obj, const GUID& iid, void** out) {
  return ((IUnknown*)obj)->QueryInterface(iid, out);
}

inline void rel(void* obj) {
  if (obj) ((IUnknown*)obj)->Release();
}

struct IAsyncInfoLike : IInspectableLike {
  virtual HRESULT get_Id(uint32_t*) = 0;
  virtual HRESULT get_Status(int*) = 0;
  virtual HRESULT get_ErrorCode(HRESULT*) = 0;
  virtual HRESULT Cancel() = 0;
  virtual HRESULT Close() = 0;
};

struct IAsyncOpLike : IInspectableLike {
  virtual HRESULT put_Completed(void*) = 0;
  virtual HRESULT get_Completed(void**) = 0;
  virtual HRESULT GetResults(void* out) = 0;
};

struct IRefLike : IInspectableLike {
  virtual HRESULT get_Value(void** out) = 0;
};

struct IRandomAccessStreamLike : IInspectableLike {
  virtual HRESULT get_Size(uint64_t*) = 0;
  virtual HRESULT put_Size(uint64_t) = 0;
  virtual HRESULT GetInputStreamAt(uint64_t pos, void** out) = 0;
};

// get_Thumbnail() returns RandomAccessStreamReference, not a stream: must OpenReadAsync first.
struct IRandomAccessStreamReferenceLike : IInspectableLike {
  virtual HRESULT OpenReadAsync(void** op) = 0;
};

struct IManagerStaticsLike : IInspectableLike {
  virtual HRESULT RequestAsync(void** op) = 0;
};

struct IManagerLike : IInspectableLike {
  virtual HRESULT GetCurrentSession(void** session) = 0;
  virtual HRESULT GetSessions(void** list) = 0;
};

struct IVectorViewLike : IInspectableLike {
  virtual HRESULT GetAt(uint32_t idx, void** out) = 0;
  virtual HRESULT get_Size(uint32_t* out) = 0;
  virtual HRESULT IndexOf(void*, uint32_t*, BOOL*) = 0;
  virtual HRESULT GetMany(uint32_t, void**, uint32_t*) = 0;
};

struct ISessionLike : IInspectableLike {
  virtual HRESULT get_SourceAppUserModelId(void** out) = 0;
  virtual HRESULT TryGetMediaPropertiesAsync(void** op) = 0;
  virtual HRESULT GetTimelineProperties(void** out) = 0;
  virtual HRESULT GetPlaybackInfo(void** out) = 0;
  virtual HRESULT TryPlayAsync(void** op) = 0;
  virtual HRESULT TryPauseAsync(void** op) = 0;
  virtual HRESULT TryStopAsync(void** op) = 0;
  virtual HRESULT _m13(void** op) = 0;
  virtual HRESULT _m14(void** op) = 0;
  virtual HRESULT _m15(void** op) = 0;
  virtual HRESULT TrySkipNextAsync(void** op) = 0;
  virtual HRESULT TrySkipPreviousAsync(void** op) = 0;
  virtual HRESULT _m18(void** op) = 0;
  virtual HRESULT _m19(void** op) = 0;
  virtual HRESULT TryTogglePlayPauseAsync(void** op) = 0;
};

struct IPlaybackInfoLike : IInspectableLike {
  virtual HRESULT get_Controls(void** out) = 0;
  virtual HRESULT get_PlaybackStatus(int* out) = 0;
  virtual HRESULT _m8(void**) = 0;
  virtual HRESULT _m9(void**) = 0;
  virtual HRESULT _m10(void**) = 0;
  virtual HRESULT _m11(void**) = 0;
};

struct IPlaybackControlsLike : IInspectableLike {
  virtual HRESULT get_IsPlayEnabled(BOOL* out) = 0;
  virtual HRESULT get_IsPauseEnabled(BOOL* out) = 0;
  virtual HRESULT _m8(BOOL*) = 0;
  virtual HRESULT _m9(BOOL*) = 0;
  virtual HRESULT _m10(BOOL*) = 0;
  virtual HRESULT _m11(BOOL*) = 0;
  virtual HRESULT get_IsNextEnabled(BOOL* out) = 0;
  virtual HRESULT get_IsPreviousEnabled(BOOL* out) = 0;
  virtual HRESULT _m14(BOOL*) = 0;
  virtual HRESULT _m15(BOOL*) = 0;
  virtual HRESULT get_IsPlayPauseToggleEnabled(BOOL* out) = 0;
};

struct IMediaPropsLike : IInspectableLike {
  virtual HRESULT get_Title(void** out) = 0;
  virtual HRESULT get_Subtitle(void**) = 0;
  virtual HRESULT get_AlbumArtist(void**) = 0;
  virtual HRESULT get_Artist(void** out) = 0;
  virtual HRESULT get_AlbumTitle(void** out) = 0;
  virtual HRESULT _m11(int*) = 0;
  virtual HRESULT _m12(void**) = 0;
  virtual HRESULT _m13(int*) = 0;
  virtual HRESULT _m14(void**) = 0;
  virtual HRESULT get_Thumbnail(void** out) = 0;
};

struct ITimelineLike : IInspectableLike {
  virtual HRESULT get_StartTime(int64_t*) = 0;
  virtual HRESULT get_EndTime(int64_t*) = 0;
  virtual HRESULT _m8(int64_t*) = 0;
  virtual HRESULT _m9(int64_t*) = 0;
  virtual HRESULT get_Position(int64_t*) = 0;
  virtual HRESULT get_LastUpdatedTime(int64_t*) = 0;
};

struct IBufferLike : IInspectableLike {
  virtual HRESULT get_Capacity(uint32_t*) = 0;
  virtual HRESULT get_Length(uint32_t*) = 0;
  virtual HRESULT put_Length(uint32_t) = 0;
};

struct IBufferByteAccessLike : IUnknown {
  virtual HRESULT Buffer(uint8_t** out) = 0;
};

struct IDataReaderFactoryLike : IInspectableLike {
  virtual HRESULT CreateDataReader(void* input, void** reader) = 0;
};

// IDataReader vtable order after IInspectable:
// get_UnconsumedBufferLength, UnicodeEncoding put/get, ByteOrder put/get,
// InputStreamOptions put/get, ReadByte, ReadBytes, ReadBuffer, ReadBoolean, ReadGuid,
// ReadInt16, ReadInt32, ReadInt64, ReadUInt16, ReadUInt32, ReadUInt64,
// ReadSingle, ReadDouble, ReadString, ReadDateTime, ReadTimeSpan, LoadAsync,
// DetachBuffer, DetachStream.
struct IDataReaderLike : IInspectableLike {
  virtual HRESULT get_UnconsumedBufferLength(uint32_t*) = 0;
  virtual HRESULT _m2(int) = 0;
  virtual HRESULT _m3(int*) = 0;
  virtual HRESULT _m4(int) = 0;
  virtual HRESULT _m5(int*) = 0;
  virtual HRESULT _m6(int) = 0;
  virtual HRESULT _m7(int*) = 0;
  virtual HRESULT ReadByte(void*) = 0;
  // WinRT out-array ABI: count, buffer, bufferSize, outLength
  virtual HRESULT ReadBytes(uint32_t count, void* buf, uint32_t bufSize, uint32_t* outLen) = 0;
  virtual HRESULT ReadBuffer(uint32_t length, void** buffer) = 0;
  virtual HRESULT _m11(void*) = 0;
  virtual HRESULT _m12(void*) = 0;
  virtual HRESULT _m13(void*) = 0;
  virtual HRESULT _m14(void*) = 0;
  virtual HRESULT _m15(void*) = 0;
  virtual HRESULT _m16(void*) = 0;
  virtual HRESULT _m17(void*) = 0;
  virtual HRESULT _m18(void*) = 0;
  virtual HRESULT _m19(void*) = 0;
  virtual HRESULT _m20(void*) = 0;
  virtual HRESULT _m21(uint32_t, void**) = 0;
  virtual HRESULT _m22(void*) = 0;
  virtual HRESULT _m23(void*) = 0;
  virtual HRESULT LoadAsync(uint32_t count, void** op) = 0;
  virtual HRESULT _m25(void**) = 0;
  virtual HRESULT _m26(void**) = 0;
};

struct HStr {
  void* h = nullptr;
  explicit HStr(const wchar_t* s) {
    if (api().WindowsCreateString && s) api().WindowsCreateString(s, (unsigned int)wcslen(s), &h);
  }
  ~HStr() { if (h && api().WindowsDeleteString) api().WindowsDeleteString(h); }
  HStr(const HStr&) = delete;
  HStr& operator=(const HStr&) = delete;
};

inline void* awaitAsync(void* opRaw, int timeoutMs = 5000) {
  if (!opRaw) return nullptr;
  IAsyncInfoLike* info = nullptr;
  if (FAILED(qI(opRaw, guids().asyncInfo, (void**)&info)) || !info) { rel(opRaw); return nullptr; }
  int st = 0;
  ULONGLONG deadline = (ULONGLONG)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count() + (ULONGLONG)timeoutMs;
  for (;;) {
    info->get_Status(&st);
    if (st != 0) break;
    if ((ULONGLONG)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count() > deadline) {
      info->Cancel();
      info->Close();
      info->Release();
      rel(opRaw);
      return nullptr;
    }
    Sleep(2);
  }
  void* result = nullptr;
  if (st == 1) ((IAsyncOpLike*)opRaw)->GetResults(&result);
  info->Close();
  info->Release();
  rel(opRaw);
  return result;
}

inline bool awaitU32(void* opRaw, uint32_t* out) {
  if (!opRaw) return false;
  IAsyncInfoLike* info = nullptr;
  if (FAILED(qI(opRaw, guids().asyncInfo, (void**)&info)) || !info) { rel(opRaw); return false; }
  int st = 0;
  ULONGLONG deadline = (ULONGLONG)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count() + 5000;
  for (;;) {
    info->get_Status(&st);
    if (st != 0) break;
    if ((ULONGLONG)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count() > deadline) {
      info->Cancel();
      info->Close();
      info->Release();
      rel(opRaw);
      return false;
    }
    Sleep(2);
  }
  uint32_t value = 0;
  bool ok = false;
  if (st == 1) {
    ok = SUCCEEDED(((IAsyncOpLike*)opRaw)->GetResults(&value));
  }
  info->Close();
  info->Release();
  rel(opRaw);
  if (ok && out) *out = value;
  return ok;
}

}  // namespace smtc_abi
