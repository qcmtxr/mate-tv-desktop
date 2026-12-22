// SMTC media worker: polls Windows.Media.Control via raw WinRT ABI.
#include "common.h"
#include "smtc.h"
#include "smtc_abi.h"
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdlib>
static bool dbg() { static int v = -1; if (v < 0) v = getenv("MATETV_DEBUG_MEDIA") ? 1 : 0; return v == 1; }
#define DBG(...) do { if (dbg()) { fprintf(stderr, __VA_ARGS__); fflush(stderr); } } while (0)
#include <deque>
#include <map>
#include <mutex>
#include <thread>

using namespace smtc_abi;

namespace {

std::mutex g_mu;
std::condition_variable g_cv;
std::deque<std::string> g_cmds;
std::atomic<bool> g_stop{false};
std::thread g_thread;
IManagerLike* g_manager = nullptr;
std::map<std::string, std::string> g_thumbCache;
std::map<std::string, int> g_thumbTries;
std::deque<std::string> g_thumbOrder;

struct State {
  bool has = false;
  std::string status;
  std::string title;
  std::string artist;
  std::string album;
  std::string app;
  bool canNext = false;
  bool canPrev = false;
  bool canPlayPause = false;
  std::string thumb;
  int64_t pos = 0;
  int64_t dur = 0;
};

std::string takeH(void* h) {
  if (!h) return std::string();
  unsigned int n = 0;
  const wchar_t* p = api().WindowsGetStringRawBuffer(h, &n);
  std::string s = p ? toUtf8(p, (int)n) : std::string();
  api().WindowsDeleteString(h);
  return s;
}

IManagerLike* createManager() {
  HStr cls(L"Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager");
  IManagerStaticsLike* st = nullptr;
  HRESULT hr = api().RoGetActivationFactory(cls.h, guids().statics, (void**)&st);
  if (FAILED(hr) || !st) return nullptr;
  void* op = nullptr;
  hr = st->RequestAsync(&op);
  st->Release();
  if (FAILED(hr) || !op) return nullptr;
  return (IManagerLike*)awaitAsync(op, 5000);
}

int sessionStatus(ISessionLike* s) {
  if (!s) return 0;
  IPlaybackInfoLike* pi = nullptr;
  if (FAILED(s->GetPlaybackInfo((void**)&pi)) || !pi) return 0;
  int st = 0;
  pi->get_PlaybackStatus(&st);
  rel(pi);
  return st;
}

std::string readThumbStream(void* streamRaw) {
  void* inputRaw = nullptr;
  void* rasRaw = nullptr;
  HRESULT hrq = qI(streamRaw, guids().randomAccessStream, &rasRaw);
  if (SUCCEEDED(hrq) && rasRaw) {
    hrq = ((IRandomAccessStreamLike*)rasRaw)->GetInputStreamAt(0, &inputRaw);
    rel(rasRaw);
  }
  DBG("open input hr=%08lx ptr=%p\n", (unsigned long)hrq, inputRaw);
  if (FAILED(hrq) || !inputRaw) return std::string();
  HStr readerCls(L"Windows.Storage.Streams.DataReader");
  IDataReaderFactoryLike* fac = nullptr;
  HRESULT hr = api().RoGetActivationFactory(readerCls.h, guids().readerFactory, (void**)&fac);
  DBG("reader factory hr=%08lx fac=%p\n", (unsigned long)hr, (void*)fac);
  if (FAILED(hr) || !fac) { rel(inputRaw); return std::string(); }
  IDataReaderLike* reader = nullptr;
  hr = fac->CreateDataReader(inputRaw, (void**)&reader);
  DBG("create reader hr=%08lx reader=%p\n", (unsigned long)hr, (void*)reader);
  fac->Release();
  rel(inputRaw);
  if (FAILED(hr) || !reader) return std::string();

  std::vector<uint8_t> out;
  for (int i = 0; i < 1024; i++) {
    void* op = nullptr;
    HRESULT hrl = reader->LoadAsync(65536, &op);
    DBG("load hr=%08lx op=%p\n", (unsigned long)hrl, op);
    if (FAILED(hrl) || !op) break;
    uint32_t got = 0;
    bool ok = awaitU32(op, &got);
    DBG("await ok=%d got=%u\n", (int)ok, got);
    if (!ok || got == 0) break;
    uint32_t len = 0;
    HRESULT hrlen = reader->get_UnconsumedBufferLength(&len);
    DBG("len hr=%08lx len=%u\n", (unsigned long)hrlen, len);
    if (FAILED(hrlen) || len == 0) break;
    if (out.size() + len > 4 * 1024 * 1024) break;
    void* ibufRaw = nullptr;
    HRESULT hrr = reader->ReadBuffer(len, &ibufRaw);
    uint32_t blen = 0, bcap = 0;
    if (SUCCEEDED(hrr) && ibufRaw) {
      IBufferLike* ib = (IBufferLike*)ibufRaw;
      ib->get_Length(&blen);
      ib->get_Capacity(&bcap);
      void* baRaw = nullptr;
      HRESULT hrb = qI(ibufRaw, guids().bufferByteAccess, &baRaw);
      uint8_t* pdata = nullptr;
      HRESULT hrg = (SUCCEEDED(hrb) && baRaw) ? ((IBufferByteAccessLike*)baRaw)->Buffer(&pdata) : E_FAIL;
      DBG("byteaccess qi=%08lx buf=%p hr=%08lx data=%p\n", (unsigned long)hrb, (void*)baRaw, (unsigned long)hrg, (void*)pdata);
      if (SUCCEEDED(hrg) && pdata && blen > 0) out.insert(out.end(), pdata, pdata + blen);
      rel(baRaw);
      rel(ibufRaw);
    }
    DBG("readbuffer hr=%08lx blen=%u bcap=%u\n", (unsigned long)hrr, blen, bcap);
    if (FAILED(hrr) || blen == 0) break;
  }
  reader->Release();
  DBG("out size=%u\n", (unsigned)out.size());
  if (out.empty()) return std::string();

  const char* mime = "image/png";
  if (out.size() > 2 && out[0] == 0xFF && out[1] == 0xD8) mime = "image/jpeg";
  else if (out.size() > 2 && out[0] == 0x42 && out[1] == 0x4D) mime = "image/bmp";
  else if (out.size() > 3 && out[0] == 0x47 && out[1] == 0x49 && out[2] == 0x46) mime = "image/gif";
  return std::string("data:") + mime + ";base64," + base64Encode(out.data(), out.size());
}

std::string resolveThumb(IMediaPropsLike* p, const std::string& title, const std::string& artist, const std::string& album) {
  std::string key = title + "|" + artist + "|" + album;
  auto it = g_thumbCache.find(key);
  if (it != g_thumbCache.end()) return it->second;
  std::string data;
  void* refRaw = nullptr;
  HRESULT hrt = p->get_Thumbnail(&refRaw);
  DBG("thumbnail hr=%08lx ptr=%p\n", (unsigned long)hrt, refRaw);
  if (SUCCEEDED(hrt) && refRaw) {
    void* cn = nullptr; HRESULT hrcn = ((IInspectableLike*)refRaw)->GetRuntimeClassName(&cn); DBG("thumb class hr=%08lx name=%s\n", (unsigned long)hrcn, takeH(cn).c_str());
    // Thumbnail is a RandomAccessStreamReference; open it asynchronously to get the actual stream.
    void* refIf = nullptr;
    HRESULT hrqi = qI(refRaw, guids().randomAccessStreamRef, &refIf);
    rel(refRaw);
    DBG("qi streamref hr=%08lx ptr=%p\n", (unsigned long)hrqi, refIf);
    if (SUCCEEDED(hrqi) && refIf) {
      void* op = nullptr;
      HRESULT hro = ((IRandomAccessStreamReferenceLike*)refIf)->OpenReadAsync(&op);
      rel(refIf);
      DBG("openread hr=%08lx op=%p\n", (unsigned long)hro, op);
      if (SUCCEEDED(hro) && op) {
        void* streamRaw = awaitAsync(op, 5000);
        DBG("stream ptr=%p\n", streamRaw);
        if (streamRaw) {
          data = readThumbStream(streamRaw);
          rel(streamRaw);
        }
      }
    }
  }
  int tries = g_thumbTries.count(key) ? g_thumbTries[key] : 0;
  if (!data.empty() || tries >= 6) {
    g_thumbCache[key] = data;
    g_thumbOrder.push_back(key);
    while (g_thumbOrder.size() > 12) {
      g_thumbCache.erase(g_thumbOrder.front());
      g_thumbOrder.pop_front();
    }
  } else {
    g_thumbTries[key] = tries + 1;
  }
  return data;
}

bool fillState(ISessionLike* s, State& st) {
  IPlaybackInfoLike* pi = nullptr;
  if (FAILED(s->GetPlaybackInfo((void**)&pi)) || !pi) return false;
  int status = 0;
  pi->get_PlaybackStatus(&status);
  if (status == 0 || status == 3) { rel(pi); return false; }
  st.status = status == 4 ? "playing" : status == 5 ? "paused" : status == 2 ? "changing" : "stopped";
  IPlaybackControlsLike* c = nullptr;
  if (SUCCEEDED(pi->get_Controls((void**)&c)) && c) {
    BOOL b = FALSE;
    if (SUCCEEDED(c->get_IsNextEnabled(&b))) st.canNext = (b != FALSE);
    b = FALSE;
    if (SUCCEEDED(c->get_IsPreviousEnabled(&b))) st.canPrev = (b != FALSE);
    b = FALSE;
    if (SUCCEEDED(c->get_IsPlayPauseToggleEnabled(&b))) st.canPlayPause = (b != FALSE);
    rel(c);
  }
  rel(pi);

  void* appH = nullptr;
  if (SUCCEEDED(s->get_SourceAppUserModelId(&appH))) st.app = takeH(appH);

  void* op = nullptr;
  if (SUCCEEDED(s->TryGetMediaPropertiesAsync(&op)) && op) {
    IMediaPropsLike* p = (IMediaPropsLike*)awaitAsync(op, 3000);
    if (p) {
      void* hTitle = nullptr;
      void* hArtist = nullptr;
      void* hAlbum = nullptr;
      if (SUCCEEDED(p->get_Title(&hTitle))) st.title = takeH(hTitle);
      if (SUCCEEDED(p->get_Artist(&hArtist))) st.artist = takeH(hArtist);
      if (SUCCEEDED(p->get_AlbumTitle(&hAlbum))) st.album = takeH(hAlbum);
      st.thumb = resolveThumb(p, st.title, st.artist, st.album);
      p->Release();
    }
  }
  st.has = true;
  return true;
}

void fillTimeline(ISessionLike* s, State& st) {
  void* tlRaw = nullptr;
  if (FAILED(s->GetTimelineProperties(&tlRaw)) || !tlRaw) return;
  ITimelineLike* tl = (ITimelineLike*)tlRaw;
  int64_t start = 0, end = 0, pos = 0, last = 0;
  tl->get_StartTime(&start);
  tl->get_EndTime(&end);
  tl->get_Position(&pos);
  tl->get_LastUpdatedTime(&last);
  rel(tl);
  double d = (double)(end - start) / 10000.0;
  if (d <= 0 || d > 604800000.0) return;
  double delta = 0;
  if (st.status == "playing") {
    FILETIME ft;
    GetSystemTimeAsFileTime(&ft);
    int64_t nowTicks = ((int64_t)ft.dwHighDateTime << 32) | ft.dwLowDateTime;
    double el = (double)(nowTicks - last) / 10000.0;
    if (el > 0 && el <= 604800000.0) delta = el;
  }
  double p = (double)(pos - start) / 10000.0 + delta;
  if (p < 0) p = 0;
  if (p > d) p = d;
  st.dur = (int64_t)llround(d);
  st.pos = (int64_t)llround(p);
}

ISessionLike* pickSession() {
  if (!g_manager) return nullptr;
  void* curRaw = nullptr;
  void* listRaw = nullptr;
  g_manager->GetCurrentSession(&curRaw);
  g_manager->GetSessions(&listRaw);
  ISessionLike* cur = (ISessionLike*)curRaw;
  IVectorViewLike* vec = (IVectorViewLike*)listRaw;
  ISessionLike* pick = nullptr;

  if (cur) {
    int st = sessionStatus(cur);
    if (st == 4) pick = cur;
  }
  if (!pick && vec) {
    uint32_t n = 0;
    vec->get_Size(&n);
    for (uint32_t i = 0; i < n && !pick; i++) {
      void* sRaw = nullptr;
      if (SUCCEEDED(vec->GetAt(i, &sRaw)) && sRaw) {
        if (sessionStatus((ISessionLike*)sRaw) == 4) pick = (ISessionLike*)sRaw;
        else rel(sRaw);
      }
    }
  }
  if (!pick && cur) {
    int st = sessionStatus(cur);
    if (st == 2 || st == 5) pick = cur;
  }
  if (!pick && vec) {
    uint32_t n = 0;
    vec->get_Size(&n);
    for (uint32_t i = 0; i < n && !pick; i++) {
      void* sRaw = nullptr;
      if (SUCCEEDED(vec->GetAt(i, &sRaw)) && sRaw) {
        int st = sessionStatus((ISessionLike*)sRaw);
        if (st == 2 || st == 5) pick = (ISessionLike*)sRaw;
        else rel(sRaw);
      }
    }
  }
  if (cur && pick != cur) rel(cur);
  if (vec) rel(vec);
  return pick;
}

void invokeAction(const std::string& cmd) {
  ISessionLike* s = pickSession();
  if (!s) return;
  IPlaybackInfoLike* pi = nullptr;
  if (FAILED(s->GetPlaybackInfo((void**)&pi)) || !pi) { rel(s); return; }
  IPlaybackControlsLike* c = nullptr;
  if (SUCCEEDED(pi->get_Controls((void**)&c)) && c) {
    int status = 0;
    pi->get_PlaybackStatus(&status);
    BOOL canToggle = FALSE, canPlay = FALSE, canPause = FALSE, canNext = FALSE, canPrev = FALSE;
    c->get_IsPlayPauseToggleEnabled(&canToggle);
    c->get_IsPlayEnabled(&canPlay);
    c->get_IsPauseEnabled(&canPause);
    c->get_IsNextEnabled(&canNext);
    c->get_IsPreviousEnabled(&canPrev);
    void* op = nullptr;
    HRESULT hr = E_FAIL;
    if (cmd == "toggle") {
      if (canToggle) hr = s->TryTogglePlayPauseAsync(&op);
      else if (status == 4 && canPause) hr = s->TryPauseAsync(&op);
      else if (canPlay) hr = s->TryPlayAsync(&op);
    } else if (cmd == "play") {
      if (canPlay) hr = s->TryPlayAsync(&op);
    } else if (cmd == "pause") {
      if (canPause) hr = s->TryPauseAsync(&op);
    } else if (cmd == "next") {
      if (canNext) hr = s->TrySkipNextAsync(&op);
    } else if (cmd == "prev") {
      if (canPrev) hr = s->TrySkipPreviousAsync(&op);
    }
    if (SUCCEEDED(hr) && op) awaitAsync(op, 2000);
    rel(c);
  }
  rel(pi);
  rel(s);
}

std::string stateJson(const State& st) {
  if (!st.has) return "{\"has\":false,\"pos\":0,\"dur\":0}";
  std::string j = "{\"has\":true,\"status\":";
  j += jsonString(st.status);
  j += ",\"title\":" + jsonString(st.title);
  j += ",\"artist\":" + jsonString(st.artist);
  j += ",\"album\":" + jsonString(st.album);
  j += ",\"app\":" + jsonString(st.app);
  j += ",\"canNext\":"; j += st.canNext ? "true" : "false";
  j += ",\"canPrev\":"; j += st.canPrev ? "true" : "false";
  j += ",\"canPlayPause\":"; j += st.canPlayPause ? "true" : "false";
  j += ",\"thumb\":"; j += st.thumb.empty() ? "null" : jsonString(st.thumb);
  j += ",\"pos\":" + std::to_string(st.pos);
  j += ",\"dur\":" + std::to_string(st.dur);
  j += "}";
  return j;
}

std::string signature(const State& st) {
  if (!st.has) return "0";
  std::string s = "1";
  const char sep = '\x1f';
  s += sep; s += st.status;
  s += sep; s += st.title;
  s += sep; s += st.artist;
  s += sep; s += st.album;
  s += sep; s += st.app;
  s += sep; s += st.canNext ? '1' : '0';
  s += sep; s += st.canPrev ? '1' : '0';
  s += sep; s += st.canPlayPause ? '1' : '0';
  s += sep; s += std::to_string(st.thumb.size());
  return s;
}

void mediaLoop() {
  bool ro = api().RoInitialize && SUCCEEDED(api().RoInitialize(1));
  if (!ro) CoInitializeEx(nullptr, COINIT_MULTITHREADED);

  bool apiOk = api().load() && guids().init();
  if (apiOk) {
    HStr cls(L"Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager");
    IManagerStaticsLike* fac = nullptr;
    HRESULT hr = api().RoGetActivationFactory(cls.h, guids().statics, (void**)&fac);
    if (FAILED(hr) || !fac) apiOk = false;
    else fac->Release();
  }
  if (!apiOk) {
    outLine("{\"has\":false,\"unsupported\":true}");
    std::unique_lock<std::mutex> lk(g_mu);
    g_cv.wait(lk, [] { return g_stop.load(); });
    return;
  }

  std::string lastSig = "?";
  int64_t lastPos = -1;
  int64_t lastDur = -1;
  int64_t lastProgressAt = 0;
  int waitMs = 700;

  for (;;) {
    std::deque<std::string> cmds;
    {
      std::unique_lock<std::mutex> lk(g_mu);
      g_cv.wait_for(lk, std::chrono::milliseconds(waitMs), [] { return g_stop.load() || !g_cmds.empty(); });
      cmds.swap(g_cmds);
    }
    if (g_stop.load()) break;
    bool handled = false;
    for (const auto& c : cmds) {
      invokeAction(c);
      handled = true;
    }
    if (handled) Sleep(150);

    if (!g_manager) g_manager = createManager();
    State st;
    if (g_manager) {
      ISessionLike* s = pickSession();
      if (s) {
        if (fillState(s, st)) fillTimeline(s, st);
        rel(s);
      }
    }

    int64_t now = (int64_t)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
    std::string sig = signature(st);
    bool active = st.has;
    if (sig != lastSig) {
      lastSig = sig;
      outLine(stateJson(st));
      lastPos = active ? st.pos : 0;
      lastDur = active ? st.dur : 0;
      lastProgressAt = now;
    } else if (active && now - lastProgressAt >= 1000 && (st.pos != lastPos || st.dur != lastDur)) {
      lastPos = st.pos;
      lastDur = st.dur;
      lastProgressAt = now;
      outLine("{\"type\":\"progress\",\"pos\":" + std::to_string(st.pos) + ",\"dur\":" + std::to_string(st.dur) + "}");
    } else if (!active && lastPos != 0) {
      lastPos = 0;
      lastDur = 0;
    }
    waitMs = active ? 500 : 700;
  }
  rel(g_manager);
  g_manager = nullptr;
  if (ro) CoUninitialize();
}

}  // namespace

void startMediaThread() {
  g_stop.store(false);
  g_thread = std::thread(mediaLoop);
}

void sendMediaCommand(const std::string& cmd) {
  {
    std::lock_guard<std::mutex> lk(g_mu);
    g_cmds.push_back(cmd);
  }
  g_cv.notify_all();
}

void stopMediaThread() {
  g_stop.store(true);
  g_cv.notify_all();
  if (g_thread.joinable()) g_thread.join();
}
