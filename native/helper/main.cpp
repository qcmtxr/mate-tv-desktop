// mate-tv-helper: native replacement for the resident PowerShell workers.
#include "common.h"
#include "smtc.h"
#include "sysinfo.h"
#include <io.h>
#include <fcntl.h>
#include <atomic>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <thread>
#include <iostream>

struct Job {
  std::string id;
  std::string cmd;
  std::string arg;
};

static std::mutex qMu;
static std::condition_variable qCv;
static std::deque<Job> qControl;
static std::deque<Job> qNet;
static std::deque<Job> qBri;
static std::atomic<bool> gStopping{false};

static void runJob(const Job& j) {
  std::string r;
  if (j.cmd == "vol") r = sysVolGet();
  else if (j.cmd == "vol!") r = sysVolSet(atoi(j.arg.c_str()));
  else if (j.cmd == "bri") r = sysBriGet();
  else if (j.cmd == "bri!") r = sysBriSet(atoi(j.arg.c_str()));
  else if (j.cmd == "bt") r = sysBtCount();
  else if (j.cmd == "net") r = sysNet();
  else r = "null";
  outLine("#" + j.id + " " + r);
}

// kind: 0=vol/setting, 1=net/bt, 2=bri（WMI 亮度查询串行时会拖慢音量，单独分线程）
static void worker(int kind) {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  std::deque<Job>& q = kind == 1 ? qNet : kind == 2 ? qBri : qControl;
  for (;;) {
    Job j;
    {
      std::unique_lock<std::mutex> lk(qMu);
      qCv.wait(lk, [&] { return gStopping.load() || !q.empty(); });
      if (gStopping.load() && q.empty()) break;
      if (q.empty()) continue;
      j = q.front();
      q.pop_front();
    }
    runJob(j);
  }
  CoUninitialize();
}

int main() {
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
  startMediaThread();
  std::thread wc(worker, 0);
  std::thread wn(worker, 1);
  std::thread wb(worker, 2);
  std::string line;
  while (std::getline(std::cin, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.empty()) continue;
    if (line == "quit") break;
    if (line[0] == 'R') {
      size_t sp = line.find(' ');
      if (sp == std::string::npos) continue;
      Job j;
      j.id = line.substr(1, sp - 1);
      std::string rest = line.substr(sp + 1);
      size_t sp2 = rest.find(' ');
      if (sp2 == std::string::npos) {
        j.cmd = rest;
      } else {
        j.cmd = rest.substr(0, sp2);
        j.arg = rest.substr(sp2 + 1);
      }
      bool isNet = (j.cmd == "net" || j.cmd == "bt");
      bool isBri = (j.cmd == "bri" || j.cmd == "bri!");
      {
        std::lock_guard<std::mutex> lk(qMu);
        (isNet ? qNet : isBri ? qBri : qControl).push_back(j);
      }
      qCv.notify_all();
      continue;
    }
    if (line == "toggle" || line == "play" || line == "pause" || line == "next" || line == "prev") {
      sendMediaCommand(line);
    }
  }
  gStopping.store(true);
  qCv.notify_all();
  stopMediaThread();
  if (wc.joinable()) wc.join();
  if (wn.joinable()) wn.join();
  if (wb.joinable()) wb.join();
  return 0;
}
