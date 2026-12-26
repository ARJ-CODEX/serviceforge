import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const { runProcess } = require('../proc.js');
const { writeFileAtomic, createAuditStore } = require('../store.js');
const { installBackLaw } = require('../back-law.js');
const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sf-hunt-'));

test('self-hunt: root mount -.mount is listed and protected', () => {
  assert.equal(core.validateUnit('-.mount'), true);
  const rows = core.parseListUnits('-.mount loaded active mounted Root Mount');
  assert.equal(rows.length, 1);
  assert.match(core.actionBlocked('-.mount', 'stop'), /essential/);
  assert.match(core.actionBlocked('-.mount', 'restart'), /essential/);
  /* Other leading-dash names stay rejected (option-injection guard). */
  assert.equal(core.validateUnit('-rf.service'), false);
  assert.equal(core.validateUnit('--help.service'), false);
});

test('self-hunt: starting power/state-change targets is blocked', () => {
  for (const u of ['poweroff.target', 'reboot.target', 'halt.target',
    'kexec.target', 'emergency.target', 'rescue.target', 'exit.target',
    'suspend.target', 'hibernate.target', 'hybrid-sleep.target',
    'suspend-then-hibernate.target', 'ctrl-alt-del.target',
    'systemd-poweroff.service', 'systemd-reboot.service']) {
    assert.match(core.actionBlocked(u, 'start'), /blocked/, `${u} start`);
    assert.match(core.actionBlocked(u, 'restart'), /blocked/, `${u} restart`);
    assert.equal(core.buildPlan('system', u, 'start').blocked !== '', true);
  }
  /* Ordinary targets/services still work. */
  assert.equal(core.actionBlocked('custom.target', 'start'), '');
  assert.equal(core.actionBlocked('ssh.service', 'start'), '');
});

test('self-hunt: buildPlan never crashes on invalid action', () => {
  for (const a of ['', 'frobnicate', undefined, null]) {
    const plan = core.buildPlan('system', 'ssh.service', a);
    assert.match(plan.blocked, /Invalid action/);
    assert.ok(plan.summary.length > 0);
  }
});

test('self-hunt: csv export neutralizes spreadsheet formulas', () => {
  const mk = description => [{ unit: 'a.service', type: 'service',
    load: 'loaded', active: 'active', sub: 'running', enabled: 'enabled',
    scope: 'system', description }];
  for (const d of ['=cmd|calc', '+2+2', '-2+2', '@SUM(A1)', '\t=cmd']) {
    const csv = core.toCsv(mk(d));
    assert.ok(csv.includes(`"'${d.replace(/\t/g, '')}`) || csv.includes(`"'`),
      `formula not neutralized: ${JSON.stringify(d)} -> ${csv}`);
    assert.ok(!csv.includes(`"${d}"`), `raw formula cell present for ${d}`);
  }
});

test('self-hunt: hostile state tokens and control chars are dropped', () => {
  const rows = core.parseListUnits([
    'a.service loaded =formula running desc',
    'b.service loaded active running evil\x1b[31mred\x07 desc',
    'c.service loaded active running normal',
  ].join('\n'));
  assert.deepEqual(rows.map(r => r.unit), ['b.service', 'c.service']);
  assert.ok(!rows[0].description.includes('\x1b'));
  const files = core.parseUnitFiles('a.service =evil -\nb.service enabled enabled');
  assert.equal(files['a.service'], undefined);
  assert.equal(files['b.service'], 'enabled');
  const show = core.parseShow('Description=x\x1b[31my\x07');
  assert.ok(!show.Description.includes('\x1b'));
});

test('self-hunt: timer parser keeps multi-token timespans and tz offsets', () => {
  const rows = core.parseListTimers([
    'Wed 2026-12-16 17:08:42 UTC 1h 2min left Wed 2026-12-16 16:08:42 UTC 1h 2min ago home.timer home.service',
    'Thu 2026-12-17 00:00:00 +0330 2 days 3h left Wed 2026-12-16 00:00:00 +0330 17h ago logrotate.timer logrotate.service',
    '- - - - apt-daily.timer apt-daily.service',
    'Wed 2026-12-16 17:08:42 UTC 4s Wed 2026-12-16 17:07:42 UTC 55s ago x.timer evil;rm.service',
  ].join('\n'));
  assert.equal(rows.length, 4);
  assert.match(rows[0].next, /2026-12-16 17:08:42/);
  assert.equal(rows[0].left, '1h 2min left');
  assert.equal(rows[0].passed, '1h 2min ago');
  assert.match(rows[1].next, /\+0330/);
  assert.equal(rows[1].left, '2 days 3h left');
  assert.equal(rows[2].next, '');
  assert.equal(rows[3].activates, ''); // hostile activates dropped
});

test('self-hunt: atomic write replaces content, keeps symlink and mode', async () => {
  const dir = tmpDir();
  const target = path.join(dir, 'real.txt');
  const link = path.join(dir, 'link.txt');
  fs.writeFileSync(target, 'old');
  fs.chmodSync(target, 0o600);
  fs.symlinkSync(target, link);
  const written = await writeFileAtomic(link, 'new content');
  assert.equal(fs.readFileSync(target, 'utf8'), 'new content');
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'symlink itself preserved');
  assert.equal(fs.statSync(target).mode & 0o777, 0o600, 'mode preserved');
  assert.equal(written, fs.realpathSync(target));
  assert.deepEqual(fs.readdirSync(dir).filter(f => f.includes('.tmp-')), []);
});

test('self-hunt: failed atomic write leaves destination and no temp', async () => {
  const dir = tmpDir();
  /* Destination is a non-empty directory: the rename must fail (a
     storage-full/crash analogue that also fails when tests run as
     root), the previous content stays, and no temp file is left. */
  const dest = path.join(dir, 'report.txt');
  fs.mkdirSync(dest);
  fs.writeFileSync(path.join(dest, 'previous.txt'), 'previous report');
  await assert.rejects(() => writeFileAtomic(dest, 'partial new'));
  assert.equal(fs.readFileSync(path.join(dest, 'previous.txt'), 'utf8'),
    'previous report');
  assert.deepEqual(fs.readdirSync(dir).filter(f => f.includes('.tmp-')), []);
});

test('self-hunt: audit cache commits only after durable write', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'audit.json');
  const store = createAuditStore(file);
  assert.equal(await store.record(
    { scope: 'user', unit: 'a.service', action: 'start', ok: true, detail: 'Completed.' }), true);
  assert.equal((await store.entries()).length, 1);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  /* Break writes: replace the directory with a file so mkdir/rename fail. */
  const dir2 = tmpDir();
  const blocker = path.join(dir2, 'blocker');
  fs.writeFileSync(blocker, 'x');
  const broken = createAuditStore(path.join(blocker, 'audit.json'));
  assert.equal(await broken.record(
    { scope: 'user', unit: 'b.service', action: 'stop', ok: true, detail: '' }), false);
  assert.deepEqual(await broken.entries(), [],
    'failed audit write must not leave a phantom cache entry');
});

test('self-hunt: corrupt audit journal is preserved, not overwritten', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'audit.json');
  fs.writeFileSync(file, '{corrupt json!!!');
  const store = createAuditStore(file);
  assert.deepEqual(await store.entries(), []);
  assert.equal(await store.record(
    { scope: 'system', unit: 'ssh.service', action: 'restart', ok: true, detail: 'Completed.' }), true);
  const backups = fs.readdirSync(dir).filter(f => f.includes('.corrupt-'));
  assert.equal(backups.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'),
    '{corrupt json!!!');
  const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].unit, 'ssh.service');
});

test('self-hunt: audit entries from disk are shape-validated and capped', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'audit.json');
  const junk = [{ at: 'not-a-date', unit: 'x.service' }, 'garbage', null,
    { at: '2026-12-16T10:00:00.000Z', scope: 'evil', unit: 'a.service',
      action: 'start', ok: 1, detail: 'x'.repeat(5000) }];
  fs.writeFileSync(file, JSON.stringify(junk));
  const store = createAuditStore(file);
  const entries = await store.entries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].scope, 'system');
  assert.ok(entries[0].detail.length <= 500);
});

test('self-hunt: proc reassembles split UTF-8 and flags truncation', async () => {
  const r = await runProcess(process.execPath,
    ['-e', 'process.stdout.write(Buffer.from("héllo→wörld"))'],
    { timeoutMs: 10000 });
  assert.equal(r.out, 'héllo→wörld');
  assert.equal(r.truncated, false);
  const big = await runProcess(process.execPath,
    ['-e', 'process.stdout.write("x".repeat(100000))'],
    { timeoutMs: 10000, cap: 1000 });
  assert.equal(big.out.length, 1000);
  assert.equal(big.truncated, true);
});

test('self-hunt: back-law IPC rejects foreign senders', () => {
  const handlers = {};
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  installBackLaw({ app: { quit() {} }, dialog: {}, ipcMain,
    appName: 'ServiceForge', getRunning: () => false, cleanup: async () => {} });
  const h = handlers['back-law:state'];
  assert.throws(() => h({}, { dirty: true }), /Blocked sender/);
  assert.throws(() => h(
    { senderFrame: { url: 'https://evil.example/index.html' } }, {}),
    /Blocked sender/);
  assert.throws(() => h(
    { senderFrame: { url: 'file:///tmp/other.html' } }, {}),
    /Blocked sender/);
  assert.deepEqual(h(
    { senderFrame: { url: 'file:///app/index.html' } }, { dirty: true }),
    { ok: true });
});

test('self-hunt: main guards, claims and warnings are wired', () => {
  const main = read('main.js');
  assert.match(main, /frame\.url !== INDEX_URL/);
  assert.match(main, /guardSender: guard/);
  assert.match(main, /if \(exportBusy\)/);
  assert.match(main, /Cannot export/);
  assert.match(main, /realpathSync\(path\.dirname\(path\.resolve\(testOut\)\)\)/);
  assert.match(main, /writeFileAtomic\(res\.filePath, body\)/);
  assert.match(main, /plans\.size >= 50/);
  assert.match(main, /auditRecorded/);
  assert.match(main, /\['\/usr\/bin\/systemctl', action, '--', unit\]/);
  assert.match(main, /Math\.floor\(Number\(lines\)\)/);
  assert.match(main, /list-timers failed/);
  assert.match(main, /list-unit-files failed/);
  assert.ok(!/fsp\.writeFile\(res\.filePath/.test(main),
    'export must not write non-atomically');
});

test('self-hunt: renderer stale-result and modal guards are wired', () => {
  const app = read('app.js');
  assert.match(app, /detailState\.scope !== sc/);
  assert.match(app, /stillThisDetail/);
  assert.match(app, /scope !== sc/);
  assert.match(app, /unitsReqSeq/);
  assert.match(app, /autoRefreshInFlight/);
  assert.match(app, /modalExecuting/);
  assert.match(app, /if \(modalOpen \|\| modalExecuting\) return;/);
  assert.match(app, /data\.scope !== scope/);
  assert.match(app, /sys\.error/);
  assert.ok(!/cssText/.test(app), 'no inline-style dead code');
  const css = read('style.css');
  assert.ok(!/^tr\{animation/m.test(css), 'no per-row animation jank');
  assert.ok(!/backdrop-filter/.test(css));
});

test('self-hunt: packaging includes store.js, CI uses npm ci', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.build.files.includes('store.js'));
  assert.match(read('.github/workflows/test.yml'), /npm ci/);
  assert.match(read('.gitignore'), /\.build-tmp\//);
});
