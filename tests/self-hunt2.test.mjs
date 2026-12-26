import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const { writeFileAtomic, createAuditStore, sanitizeEntry } = require('../store.js');
const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sf-hunt2-'));

test('self-hunt2: shutdown/umount/sleep and rescue services cannot be started', () => {
  for (const u of ['shutdown.target', 'umount.target', 'sleep.target',
    'rescue.service', 'emergency.service', 'systemd-exit.service']) {
    assert.match(core.actionBlocked(u, 'start'), /blocked/, `${u} start`);
    assert.match(core.actionBlocked(u, 'restart'), /blocked/, `${u} restart`);
  }
});

test('self-hunt2: essential core targets cannot be started/restarted', () => {
  for (const u of ['multi-user.target', 'graphical.target', 'basic.target',
    'sysinit.target', 'local-fs.target', 'sockets.target', 'default.target',
    'getty.target']) {
    assert.match(core.actionBlocked(u, 'start'), /essential/, `${u} start`);
    assert.match(core.actionBlocked(u, 'restart'), /essential/, `${u} restart`);
  }
  /* Ordinary targets still work. */
  assert.equal(core.actionBlocked('custom.target', 'start'), '');
  assert.equal(core.actionBlocked('network.target', 'start'), '');
});

test('self-hunt2: plan argv puts -- before the unit (root mount safe)', () => {
  const plan = core.buildPlan('system', '-.mount', 'start');
  assert.deepEqual(plan.argv,
    ['pkexec', '/usr/bin/systemctl', 'start', '--', '-.mount']);
  assert.equal(plan.display, 'pkexec /usr/bin/systemctl start -- -.mount');
  const user = core.buildPlan('user', 'dummy.service', 'stop');
  assert.deepEqual(user.argv, ['systemctl', '--user', 'stop', '--', 'dummy.service']);
});

test('self-hunt2: timer dates parse for IRST/MSK/UTC/numeric offsets', () => {
  /* Date.parse('... IRST') is NaN, which killed countdowns in Tehran. */
  const irst = core.parseTimerDate('Wed 2026-12-16 17:08:42 IRST');
  assert.ok(irst > 0);
  const local = new Date(irst);
  assert.equal(local.getHours(), 17);
  assert.equal(local.getMinutes(), 8);
  assert.ok(core.parseTimerDate('Wed 2026-12-16 17:08:42 MSK') > 0);
  assert.equal(core.parseTimerDate('Wed 2026-12-16 17:08:42 UTC'),
    Date.UTC(2026, 11, 16, 17, 8, 42));
  assert.equal(core.parseTimerDate('Wed 2026-12-16 17:08:42 +0330'),
    Date.UTC(2026, 11, 16, 13, 38, 42));
  assert.equal(core.parseTimerDate('Wed 2026-13-40 17:08:42 IRST'), 0);
  assert.equal(core.parseTimerDate('-'), 0);
  assert.equal(core.parseTimerDate(''), 0);
});

test('self-hunt2: masked-runtime counts as masked in filter and summary', () => {
  const units = [{ unit: 'a.service', type: 'service', active: 'inactive',
    enabled: 'masked-runtime', description: '' }];
  assert.equal(core.filterUnits(units, { enabled: 'masked' }).length, 1);
  assert.equal(core.filterUnits(units, { enabled: 'other' }).length, 0);
  assert.equal(core.summarize(units).masked, 1);
});

test('self-hunt2: read-back verification catches false success', () => {
  assert.equal(core.verifyActionState('start',
    { ActiveState: 'active', SubState: 'running', UnitFileState: 'enabled' }), '');
  assert.match(core.verifyActionState('start',
    { ActiveState: 'failed', SubState: 'failed', UnitFileState: 'enabled' }),
    /not active/);
  /* Oneshot ending inactive/exited with success is legitimate. */
  assert.equal(core.verifyActionState('start',
    { ActiveState: 'inactive', SubState: 'exited', Result: 'success',
      UnitFileState: 'static' }), '');
  assert.match(core.verifyActionState('stop',
    { ActiveState: 'active', SubState: 'running' }), /still active/);
  assert.equal(core.verifyActionState('stop',
    { ActiveState: 'inactive', SubState: 'dead' }), '');
  assert.match(core.verifyActionState('mask',
    { ActiveState: 'inactive', UnitFileState: 'enabled' }), /not masked/);
  assert.equal(core.verifyActionState('mask',
    { ActiveState: 'inactive', UnitFileState: 'masked-runtime' }), '');
  assert.match(core.verifyActionState('unmask',
    { ActiveState: 'inactive', UnitFileState: 'masked' }), /still masked/);
  assert.match(core.verifyActionState('enable', {}), /could not be verified/);
});

test('self-hunt2: dangling symlink export creates target, keeps link', async () => {
  const dir = tmpDir();
  const target = path.join(dir, 'sub', 'real.txt');
  const link = path.join(dir, 'link.txt');
  fs.symlinkSync(target, link);
  const written = await writeFileAtomic(link, 'hello');
  assert.equal(fs.readFileSync(target, 'utf8'), 'hello');
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'link preserved');
  assert.equal(written, target);
});

test('self-hunt2: audit entries strip control chars and escapes', () => {
  const e = sanitizeEntry({ at: new Date().toISOString(), scope: 'user',
    unit: 'a.service\nEVIL', action: 'start\x1b[31m', ok: true,
    detail: 'x\x00y\x07z' });
  assert.ok(!/[\x00-\x1f\x7f\x1b]/.test(e.unit + e.action + e.detail));
});

test('self-hunt2: oversized audit journal is preserved, not read whole', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'audit.json');
  fs.writeFileSync(file, '[' + ' '.repeat(4_100_000) + ']');
  const store = createAuditStore(file);
  assert.deepEqual(await store.entries(), []);
  assert.equal(await store.record({ scope: 'user', unit: 'a.service',
    action: 'start', ok: true, detail: 'Completed.' }), true);
  const backups = fs.readdirSync(dir).filter(f => f.includes('.corrupt-'));
  assert.equal(backups.length, 1);
  assert.ok(fs.statSync(path.join(dir, backups[0])).size > 4_000_000);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 1);
});

test('self-hunt2: report warning and hostile fields are sanitized', () => {
  const units = [{ unit: 'a.service', type: 'service', load: 'loaded',
    active: 'active', sub: 'running', enabled: 'enabled',
    description: 'x\ty\nz' }];
  const report = core.buildReport(units,
    { scope: 'system', host: 'h', warning: 'list truncated' });
  assert.match(report, /Warning: list truncated/);
  assert.ok(!report.includes('x\ty'));
});

test('self-hunt2: main wiring — env allowlist, --, timeout, read-back, scope', () => {
  const main = read('main.js');
  assert.match(main, /function childEnv\(\)/);
  assert.ok(!/env: \{ \.\.\.process\.env/.test(main),
    'child env must not inherit DBUS_SYSTEM_BUS_ADDRESS/LD_*/SYSTEMD_*');
  assert.match(main, /'cat', '--', unit/);
  assert.match(main, /'list-dependencies', '--reverse'.*'--', unit/);
  assert.match(main, /may or may not have changed state/);
  assert.match(main, /verifyActionState\(action, core\.parseShow\(back\.out\)\)/);
  assert.match(main, /throw new Error\('Invalid scope'\)/);
  assert.match(main, /parseTimerDate\(t\.next\)/);
  assert.match(main, /setPermissionRequestHandler/);
  assert.match(main, /will-attach-webview/);
  const store = read('store.js');
  assert.match(store, /write verification failed/);
  assert.match(store, /audit journal too large/);
  assert.ok(!/rename\(filePath, backup\)\.catch/.test(store),
    'corrupt journal backup failure must not be swallowed');
});

test('self-hunt2: renderer wiring — no inline handler, seq, cap, banner', () => {
  const app = read('app.js');
  assert.ok(!/onclick=/.test(app), 'inline onclick is blocked by CSP');
  assert.match(app, /renderSeq/);
  assert.match(app, /modalGen/);
  assert.match(app, /ROW_CAP = 600/);
  assert.match(app, /metaBanner/);
  assert.match(app, /aria-modal="true"/);
  assert.match(app, /journalSeq/);
  assert.match(app, /fileSeq/);
  assert.match(read('index.html'), /id="metaBanner"/);
});

test('self-hunt2: docs/guide parity and gitignore secrets', () => {
  assert.match(read('GUIDE.md'), /pkexec \/usr\/bin\/systemctl <action> -- <unit>/);
  assert.match(read('guide.js'), /shutdown, umount, sleep/);
  assert.match(read('README.md'), /essential core targets/);
  const gi = read('.gitignore');
  assert.match(gi, /^\.env$/m);
  assert.match(gi, /\*\.pem/);
  assert.match(read('.github/workflows/test.yml'), /permissions:/);
});
