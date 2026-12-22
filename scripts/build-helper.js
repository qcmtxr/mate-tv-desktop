'use strict';
// Build native/helper/*.cpp -> scripts/matetv-helper.exe (MinGW-w64 g++).
// Flags: --optional (missing compiler is only a warning; helper features stay unavailable)
//        --force    (always rebuild)
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repo = path.resolve(__dirname, '..');
const srcDir = path.join(repo, 'native', 'helper');
const out = path.join(repo, 'scripts', 'matetv-helper.exe');
const tmp = out + '.tmp.exe';
const srcNames = ['main.cpp', 'sysinfo.cpp', 'smtc.cpp', 'common.h', 'sysinfo.h', 'smtc.h', 'smtc_abi.h'];
const sources = srcNames.map((f) => path.join(srcDir, f));
const optional = process.argv.includes('--optional');
const force = process.argv.includes('--force');

function upToDate() {
  if (force || !fs.existsSync(out)) return false;
  const outMs = fs.statSync(out).mtimeMs;
  const inputs = [...sources, __filename].filter((p) => fs.existsSync(p));
  return inputs.every((p) => fs.statSync(p).mtimeMs <= outMs);
}

if (upToDate()) {
  console.log('[build-helper] up to date:', path.relative(repo, out));
  process.exit(0);
}

function findCompiler() {
  if (process.env.MATETV_CXX) return process.env.MATETV_CXX;
  const candidates = [
    'g++', 'x86_64-w64-mingw32-g++',
    'C:\\msys64\\mingw64\\bin\\g++.exe',
    'C:\\mingw64\\bin\\g++.exe',
  ];
  for (const cmd of candidates) {
    const r = spawnSync(cmd, ['--version'], { stdio: 'ignore' });
    if (!r.error && r.status === 0) return cmd;
  }
  return null;
}

const cc = findCompiler();
if (!cc) {
  const msg = '[build-helper] no C++ compiler found (need MinGW-w64 g++ in PATH or MATETV_CXX)';
  if (optional) {
    console.warn(msg + '; continuing without native helper');
    process.exit(0);
  }
  console.error(msg);
  process.exit(1);
}

const args = [
  '-std=c++17', '-O2', '-fno-devirtualize', '-Wall', '-Wextra', '-Wno-cast-function-type',
  '-I', srcDir, ...sources.slice(0, 3), '-o', tmp,
  '-lole32', '-loleaut32', '-luuid', '-lsetupapi', '-lcfgmgr32', '-lwlanapi', '-lwbemuuid',
  '-static-libgcc', '-static-libstdc++',
];
console.log('[build-helper]', cc, '->', path.relative(repo, out));
const r = spawnSync(cc, args, { stdio: 'inherit' });
if (r.status !== 0) {
  try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  process.exit(r.status || 1);
}
fs.renameSync(tmp, out);
console.log('[build-helper] ok', out, fs.statSync(out).size + ' bytes');
