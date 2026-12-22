'use strict';
// Native helper client: spawns scripts/matetv-helper.exe and multiplexes its line protocol.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function createHelper({ appRoot }) {
  const exe = path.join(appRoot, 'scripts', 'matetv-helper.exe')
    .replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
  const available = fs.existsSync(exe);

  let proc = null;
  let buf = '';
  let nextId = 1;
  let stopped = false;
  let failStreak = 0;
  let sawValidLine = false;
  let restartTimer = null;
  const pending = new Map();
  const mediaHandlers = { state: [], progress: [], unsupported: [] };

  const emit = (kind, payload) => {
    for (const fn of mediaHandlers[kind]) {
      try { fn(payload); } catch (e) { console.error('[helper] handler failed:', e.message); }
    }
  };

  function handleLine(line) {
    if (!line) return;
    if (line[0] === '#') {
      const sp = line.indexOf(' ');
      const id = Number(sp > 1 ? line.slice(1, sp) : '');
      const result = sp > 0 ? line.slice(sp + 1) : '';
      const job = pending.get(id);
      if (job) { pending.delete(id); clearTimeout(job.timer); job.resolve(result); }
      return;
    }
    if (line[0] === '{') {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      sawValidLine = true;
      failStreak = 0;
      if (msg.type === 'progress') { emit('progress', msg); return; }
      if (msg.unsupported) emit('unsupported', msg);
      emit('state', msg);
    }
  }

  function attach(p) {
    buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      if (proc !== p) return;
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, i).trim());
        buf = buf.slice(i + 1);
      }
    });
    let errTail = '';
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', (d) => { errTail = (errTail + d).slice(-500); });
    p.stdin.on('error', () => {});
    const drop = () => {
      if (proc !== p) return;
      if (errTail.trim()) console.error('[helper] stderr:', errTail.trim());
      proc = null;
      buf = '';
      for (const [, job] of pending) { clearTimeout(job.timer); job.resolve(null); }
      pending.clear();
      emit('state', { has: false, pos: 0, dur: 0 });
      if (stopped) return;
      if (!sawValidLine) {
        failStreak += 1;
        if (failStreak >= 3) {
          console.error('[helper] failed 3 times in a row; giving up restart');
          return;
        }
      } else {
        sawValidLine = false;
      }
      restartTimer = setTimeout(() => { restartTimer = null; launch(); }, 4000);
    };
    p.on('exit', drop);
    p.on('error', (e) => { errTail += ' spawn-error: ' + e.message; drop(); });
  }

  function launch() {
    if (proc || stopped) return false;
    try {
      const p = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      proc = p;
      attach(p);
      return true;
    } catch (e) {
      console.error('[helper] spawn failed:', e.message);
      return false;
    }
  }

  function ensure() {
    if (!available || stopped) return false;
    if (!proc) {
      if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
      launch();
    }
    return !!proc;
  }

  return {
    available,
    start() { return ensure(); },
    command(cmd) {
      if (!ensure()) return false;
      try { proc.stdin.write(cmd + '\n'); return true; } catch { return false; }
    },
    request(cmd, timeout = 8000) {
      if (!ensure()) return Promise.resolve(null);
      return new Promise((resolve) => {
        const id = nextId++;
        const timer = setTimeout(() => { pending.delete(id); resolve(null); }, timeout);
        pending.set(id, { resolve, timer });
        try { proc.stdin.write('R' + id + ' ' + cmd + '\n'); } catch {
          clearTimeout(timer);
          pending.delete(id);
          resolve(null);
        }
      });
    },
    onState(fn) { mediaHandlers.state.push(fn); },
    onProgress(fn) { mediaHandlers.progress.push(fn); },
    onUnsupported(fn) { mediaHandlers.unsupported.push(fn); },
    kill() {
      stopped = true;
      if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
      if (proc) {
        try { proc.stdin.write('quit\n'); proc.kill(); } catch { /* already gone */ }
        proc = null;
      }
    },
  };
}

module.exports = { createHelper };
