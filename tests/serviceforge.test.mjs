import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const root = path.join(import.meta.dirname, '..');

test('validateUnit accepts real unit names', () => {
  for (const u of ['dbus.service', 'apt-daily.timer', 'dev-hugepages.mount',
    '-.mount'.replace('-', 'x'), 'getty@tty1.service', 'user@1000.service',
    'systemd-fsck@dev-disk-by\\x2duuid-abc.service', 'a.socket',
    'multi-user.target', 'run-user-1000.mount', 'foo_bar-1.2.service']) {
    assert.equal(core.validateUnit(u), true, u);
  }
});

test('validateUnit rejects hostile names', () => {
  const hostile = [
    'foo.service; rm -rf /', 'foo.service && reboot', '$(reboot).service',
    '`reboot`.service', 'foo|bar.service', '../../etc/passwd.service',
    '/etc/systemd/system/foo.service', 'foo/bar.service', '..service',
    '.hidden.service', '-rf.service', '--help.service', 'foo service.service',
    'foo.service\nbar.service', 'foo.service\0', '', 'service', 'foo.exe',
    'foo.service ', ' foo.service', "foo'.service", 'foo".service',
    'foo*.service', 'foo?.service', 'foo~.service', 'foo#.service',
    'a'.repeat(230) + '.service', null, undefined, 42, {}, ['x.service'],
    'foo.service;systemctl stop dbus', 'foo$(id).timer', 'a..b.service',
  ];
  for (const u of hostile) assert.equal(core.validateUnit(u), false, String(u));
});

test('parseListUnits parses real-shaped output and drops junk', () => {
  const text = [
    'dbus.service loaded active running D-Bus System Message Bus',
    'apt-daily.timer loaded inactive dead Daily apt download activities',
    'broken.service loaded failed failed Broken thing',
    'nodesc.service loaded active exited',
    '● weird.service loaded active running Bullet prefix line',
    'garbage line here',
    'evil;rm.service loaded active running nope',
    '',
  ].join('\n');
  const rows = core.parseListUnits(text);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].description, 'D-Bus System Message Bus');
  assert.equal(rows[1].type, 'timer');
  assert.equal(rows[2].active, 'failed');
  assert.equal(rows[3].description, '');
});

test('parseUnitFiles + mergeUnits adds not-loaded units', () => {
  const files = core.parseUnitFiles([
    'dbus.service static -', 'ssh.service enabled enabled',
    'masked-thing.service masked enabled', 'junk', 'x.slice static -',
  ].join('\n'));
  assert.equal(files['ssh.service'], 'enabled');
  const merged = core.mergeUnits(
    core.parseListUnits('dbus.service loaded active running Bus'),
    files, 'system');
  const ssh = merged.find(u => u.unit === 'ssh.service');
  assert.equal(ssh.load, 'not-loaded');
  assert.equal(ssh.active, 'inactive');
  assert.equal(merged.find(u => u.unit === 'dbus.service').enabled, 'static');
  assert.ok(!merged.some(u => u.unit === 'x.slice'));
});

test('parseListTimers parses dated and placeholder rows', () => {
  const text = [
    'Wed 2026-12-16 17:08:42 UTC 4s Wed 2026-12-16 17:07:42 UTC 55s ago home.timer home.service',
    '- - - - apt-daily.timer apt-daily.service',
    'Thu 2026-12-17 00:00:00 UTC 6h left Wed 2026-12-16 00:00:00 UTC 17h ago logrotate.timer logrotate.service',
  ].join('\n');
  const rows = core.parseListTimers(text);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].unit, 'home.timer');
  assert.equal(rows[0].activates, 'home.service');
  assert.match(rows[0].next, /2026-12-16/);
  assert.equal(rows[1].next, '');
  assert.equal(rows[2].unit, 'logrotate.timer');
});

test('parseShow, splitUnits, dependencies', () => {
  const p = core.parseShow('Id=dbus.service\nMainPID=123\nRequires=dbus.socket evil;rm.service system.slice\nBad Key=x\nDescription=Has = sign inside');
  assert.equal(p.Id, 'dbus.service');
  assert.equal(p.Description, 'Has = sign inside');
  assert.deepEqual(core.splitUnits(p.Requires), ['dbus.socket', 'system.slice']);
  const deps = core.parseDependencies(
    'basic.target\n  dbus.socket\n  evil;rm.service\nbasic.target\n', 'basic.target');
  assert.deepEqual(deps, ['dbus.socket']);
});

test('sanitizeText strips terminal escapes and control chars', () => {
  const dirty = '\x1b[31mred\x1b[0m \x1b]8;;http://evil\x07link\x1b]8;;\x07 a\x00b\x07c\td\ne';
  const clean = core.sanitizeText(dirty);
  assert.ok(!clean.includes('\x1b'));
  assert.ok(!clean.includes('\x00'));
  assert.match(clean, /red/);
  assert.equal(core.sanitizeText('x'.repeat(100), 10).length, 10);
});

test('essential units block destructive actions only', () => {
  for (const u of ['dbus.service', 'systemd-journald.service',
    'systemd-logind.service', 'display-manager.service', 'gdm3.service',
    'user@1000.service', 'getty@tty1.service', 'NetworkManager.service']) {
    for (const a of ['stop', 'restart', 'disable', 'mask']) {
      assert.match(core.actionBlocked(u, a), /essential/, `${u} ${a}`);
    }
    assert.equal(core.actionBlocked(u, 'start'), '');
    assert.equal(core.actionBlocked(u, 'enable'), '');
  }
  assert.match(core.actionBlocked('multi-user.target', 'stop'), /essential|target/);
  assert.match(core.actionBlocked('custom.target', 'mask'), /target/);
  assert.match(core.actionBlocked('home.mount', 'mask'), /mount/);
  assert.equal(core.actionBlocked('ssh.service', 'restart'), '');
  assert.match(core.actionBlocked('system.slice', 'stop'), /dependency context/);
  assert.match(core.actionBlocked('session-2.scope', 'stop'), /essential|dependency/);
  assert.equal(core.actionBlocked('home.mount', 'stop'), '');
  assert.equal(core.actionBlocked('custom.target', 'start'), '');
  assert.match(core.actionBlocked('ssh.service', 'frobnicate'), /Invalid action/);
  assert.match(core.actionBlocked('evil;rm.service', 'start'), /Invalid unit/);
});

test('buildPlan produces exact fixed argv and warnings', () => {
  const user = core.buildPlan('user', 'dummy.service', 'start');
  assert.deepEqual(user.argv, ['systemctl', '--user', 'start', '--', 'dummy.service']);
  assert.equal(user.needsAdmin, false);
  const sys = core.buildPlan('system', 'ssh.service', 'restart');
  assert.deepEqual(sys.argv, ['pkexec', '/usr/bin/systemctl', 'restart', '--', 'ssh.service']);
  assert.equal(sys.needsAdmin, true);
  assert.match(sys.summary, /administrator/);
  const mask = core.buildPlan('user', 'dummy.service', 'mask');
  assert.match(mask.warnings.join(' '), /\/dev\/null/);
  const blocked = core.buildPlan('system', 'dbus.service', 'stop');
  assert.match(blocked.blocked, /essential/);
});

test('filterUnits filters and sorts', () => {
  const units = core.mergeUnits(core.parseListUnits([
    'b.service loaded active running Bee',
    'a.service loaded failed failed Ay',
    'c.timer loaded inactive dead Cee timer',
    'd.socket loaded active listening Dee socket',
  ].join('\n')), { 'b.service': 'enabled', 'a.service': 'disabled',
    'c.timer': 'static', 'd.socket': 'masked' }, 'system');
  assert.equal(core.filterUnits(units, {})[0].unit, 'a.service'); // failed first
  assert.deepEqual(core.filterUnits(units, { type: 'timer' }).map(u => u.unit), ['c.timer']);
  assert.deepEqual(core.filterUnits(units, { state: 'failed' }).map(u => u.unit), ['a.service']);
  assert.deepEqual(core.filterUnits(units, { enabled: 'masked' }).map(u => u.unit), ['d.socket']);
  assert.deepEqual(core.filterUnits(units, { query: 'BEE' }).map(u => u.unit), ['b.service']);
  assert.deepEqual(core.filterUnits(units, { query: 'zzz' }), []);
  assert.deepEqual(core.filterUnits(units, { sort: 'name' }).map(u => u.unit),
    ['a.service', 'b.service', 'c.timer', 'd.socket']);
  const s = core.summarize(units);
  assert.deepEqual([s.total, s.active, s.failed, s.enabled, s.masked], [4, 2, 1, 1, 1]);
});

test('formatting helpers', () => {
  assert.equal(core.formatBytes(0), '');
  assert.equal(core.formatBytes(2048), '2 KiB');
  assert.match(core.formatBytes(5 * 1024 * 1024), /MiB/);
  assert.equal(core.formatCpuTime(0), '');
  assert.match(core.formatCpuTime(90e9), /1 min 30 s/);
  assert.equal(core.countdown(100000, 40000), 'in 1m 0s');
  assert.equal(core.countdown(40000, 100000), '1m 0s ago');
  assert.equal(core.countdown(0, 1000), '');
});

test('report and csv escape hostile descriptions', () => {
  const units = [{ unit: 'a.service', type: 'service', load: 'loaded',
    active: 'active', sub: 'running', enabled: 'enabled', scope: 'system',
    description: 'x\ty\nz "quoted", comma' }];
  const report = core.buildReport(units, { scope: 'system', host: 'h' });
  assert.match(report, /ServiceForge unit report/);
  assert.ok(!report.includes('x\ty'));
  const csv = core.toCsv(units);
  assert.match(csv, /"x\ty\nz ""quoted"", comma"/);
});

test('scale: parse 50k units correctly', () => {
  const lines = [];
  for (let i = 0; i < 50000; i++) {
    lines.push(`svc-${i}.service loaded ${i % 97 === 0 ? 'failed' : 'active'} running Service number ${i}`);
  }
  const t0 = Date.now();
  const rows = core.parseListUnits(lines.join('\n'));
  const elapsed = Date.now() - t0;
  assert.equal(rows.length, 50000);
  assert.equal(rows.filter(r => r.active === 'failed').length,
    Math.ceil(50000 / 97));
  assert.ok(elapsed < 5000, `parse took ${elapsed}ms`);
});

/* ---- static safety checks on shipped sources ---- */
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('renderer is sandboxed with strict CSP and no Node access', () => {
  const main = read('main.js');
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /setWindowOpenHandler/);
  const html = read('index.html');
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /object-src 'none'/);
  const app = read('app.js');
  assert.ok(!/require\(|process\.|__dirname|eval\(|new Function/.test(app));
  assert.ok(!/style=/.test(app), 'no inline styles (CSP style-src self)');
  assert.ok(!/https?:\/\//.test(app.replace('github.com/ARJ-CODEX', '')));
});

test('main never uses a shell and validates IPC inputs', () => {
  const main = read('main.js');
  assert.ok(!/shell:\s*true/.test(main));
  assert.ok(!/exec\(|execSync/.test(main));
  assert.match(main + read('proc.js'), /shell: false/);
  assert.match(main, /validateUnit/);
  assert.match(main, /actionBlocked/);
  assert.match(main, /pkexec/);
  assert.match(main, /before-quit/); // child cleanup, no zombies
  assert.match(main, /SIGKILL/); // timeout kill
  const preload = read('preload.js');
  assert.ok(!/ipcRenderer\.send|exposeInMainWorld\('electron'/.test(preload));
});

test('package config: AppImage + deb only, FORGE identity', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.author, 'A.R.J');
  assert.equal(pkg.build.productName, 'ServiceForge');
  const targets = pkg.build.linux.target.map(t => t.target).sort();
  assert.deepEqual(targets, ['AppImage', 'deb']);
  assert.ok(!JSON.stringify(pkg).match(/"target":\s*"(nsis|dmg|zip|tar)/));
});

test('no white in icon sources, license is proprietary A.R.J', () => {
  assert.ok(!/#fff|#ffffff|white/i.test(read('icon.svg')));
  assert.match(read('LICENSE'), /A\.R\.J Proprietary License/);
  assert.ok(fs.existsSync(path.join(root, 'icon-contact-sheet.png')));
});
