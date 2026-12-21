'use strict';
// 全量 JS 语法检查：主进程/脚本/测试按 CommonJS，renderer/js 按浏览器 ESM（复制为 .mjs 后在 Node 检查）。
// 只遍历明确的源码目录，绝不递归 node_modules、dist、userData* 等生成物。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const dirs = ['main', 'renderer/js', 'smoke', 'scripts', 'tools'];
const files = ['main.js', 'preload.js'];

for (const dir of dirs) {
  const abs = path.join(root, dir);
  let entries;
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); }
  catch (e) { console.error(`[check] missing dir ${dir}: ${e.message}`); process.exit(1); }
  for (const e of entries) if (e.isFile() && e.name.endsWith('.js')) files.push(path.join(dir, e.name).replace(/\\/g, '/'));
}

const rendererDir = path.join(root, 'renderer', 'js') + path.sep;
let failed = 0;
for (const rel of files.sort()) {
  const abs = path.join(root, rel);
  let checkPath = abs;
  let tmp = null;
  if (abs.startsWith(rendererDir)) {
    tmp = path.join(os.tmpdir(), `matetv-check-${process.pid}-${path.basename(rel, '.js')}.mjs`);
    fs.copyFileSync(abs, tmp);
    checkPath = tmp;
  }
  try {
    const r = spawnSync(process.execPath, ['--check', checkPath], { encoding: 'utf8' });
    if (r.status === 0) console.log(`ok  ${rel}`);
    else {
      failed++;
      console.error(`FAIL ${rel}\n${r.stderr || r.stdout || `exit ${r.status}`}`);
    }
  } finally {
    if (tmp) { try { fs.unlinkSync(tmp); } catch { /* 临时文件清理失败不致命 */ } }
  }
}

if (failed) {
  console.error(`[check] ${failed}/${files.length} file(s) failed syntax check`);
  process.exit(1);
}
console.log(`[check] ${files.length} JS file(s) passed`);
