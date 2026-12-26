import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { runProcess } = require('../proc.js');
const root = path.join(import.meta.dirname, '..');

async function assertDead(pid) {
  for (let i = 0; i < 40; i++) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise(r => setTimeout(r, 50));
  }
  assert.fail(`grandchild ${pid} still alive (orphaned)`);
}

test('spawn: grandchild holding pipes cannot hang the wrapper or survive it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-test-'));
  const pidFile = path.join(dir, 'pid');
  const start = Date.now();
  const r = await runProcess('/bin/sh',
    ['-c', `sleep 30 & echo $! > ${pidFile}; echo started; exit 3`],
    { timeoutMs: 10000 });
  assert.equal(r.code, 3);
  assert.match(r.out, /started/);
  assert.ok(Date.now() - start < 5000, 'settled promptly despite open pipes');
  await assertDead(Number(fs.readFileSync(pidFile, 'utf8')));
});

test('spawn: timeout kills the whole process group, settles bounded', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-test-'));
  const pidFile = path.join(dir, 'pid');
  const start = Date.now();
  const r = await runProcess('/bin/sh',
    ['-c', `sleep 30 & echo $! > ${pidFile}; wait`],
    { timeoutMs: 500 });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - start < 6000, 'timeout path is bounded');
  await assertDead(Number(fs.readFileSync(pidFile, 'utf8')));
});

test('CSP: strict style-src kept, no inline style attributes in renderer', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /style-src 'self'/);
  assert.doesNotMatch(html, /unsafe-inline/);
  for (const f of ['app.js', 'guide.js', 'index.html']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.doesNotMatch(src, /\sstyle="/, `${f} must use stylesheet classes, not style attributes`);
  }
});

test('path guard + audit journal: canonical fixture check, atomic audit write', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(main, /realpathSync\(path\.resolve\(dir\)\)/);
  assert.match(main, /'\/proc', '\/sys', '\/dev'/);
  const store = fs.readFileSync(path.join(root, 'store.js'), 'utf8');
  assert.match(store, /\.tmp-/);
  assert.match(store, /fsp\.rename\(tmp, target\)/);
  assert.match(store, /cache = next;/); // commit only after durable write
});
