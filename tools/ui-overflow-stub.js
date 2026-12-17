'use strict';
/* ServiceForge overflow-audit stub by A.R.J (2026-12-17). Hostile seeded
   data: long unbroken unit names/descriptions/paths, huge summary counts,
   far-future countdowns, so tools/ui-overflow.js can prove nothing
   overflows its frame. */
const { contextBridge } = require('electron');
const LONG = 'VeryLongUnbrokenLabelThatMustNeverOverflowItsFrame1234567890';
const PATH = '/home/user/' + 'a-very-long-directory-name/'.repeat(6) +
  'file-name-that-is-also-very-long.txt';
const unit = (name, active, scope) => ({
  unit: name, type: 'service', scope, active, sub: active === 'failed' ? 'failed' : 'running',
  enabled: 'enabled', description: LONG + ' ' + PATH,
});
const unitsFor = scope => ({
  scope, error: '',
  units: [
    unit(LONG + '.service', 'failed', scope),
    unit('ssh.service', 'active', scope),
    unit('a-very-long-timer-name-that-keeps-going-and-going.timer', 'active', scope),
  ],
  summary: { total: 1234567, failed: 123456, active: 987654, enabled: 876543,
    masked: 76543, byType: { service: 123456, socket: 23456, timer: 3456,
      mount: 456, target: 56 } },
});
const timersFor = scope => ({
  scope, error: '',
  timers: [
    { unit: LONG + '.timer', type: 'timer', active: 'active', enabled: 'enabled',
      description: LONG, next: 'Wed 2026-12-17 23:59:59 +0330 ' + LONG,
      nextMs: Date.now() + 9999 * 86400000, last: 'Tue 2026-12-16 01:02:03 +0330 ' + LONG,
      lastMs: Date.now() - 999 * 86400000, activates: LONG + '.service' },
    { unit: 'daily-backup.timer', type: 'timer', active: 'active', enabled: 'enabled',
      description: 'Daily backup', next: 'Thu 2026-12-18 02:30:00 +0330',
      nextMs: Date.now() + 3600000, last: '', lastMs: 0, activates: 'daily-backup.service' },
  ],
});
contextBridge.exposeInMainWorld('serviceForge', {
  reportExitState: () => {},
  units: async scope => unitsFor(scope),
  timers: async scope => timersFor(scope),
  detail: async (scope, name) => ({
    unit: name, description: LONG + ' ' + PATH, active: 'failed', sub: 'failed',
    enabled: 'enabled', type: 'service', essential: true, error: LONG,
    load: 'loaded', mainPid: 123456789, memory: '123.4G', cpu: '123456h 59min',
    since: 'Wed 2026-12-17 04:45:36 +0330 ' + LONG, inactiveSince: '',
    result: 'exit-code', restarts: 123456789, execStatus: 'code=exited, status=1/FAILURE ' + LONG,
    user: LONG, group: LONG, workingDirectory: PATH,
    fragmentPath: '/usr/lib/systemd/system/' + LONG + '.service',
    sourcePath: PATH, nextElapse: 'Wed 2026-12-17 23:59:59 +0330 ' + LONG,
    lastTrigger: 'Tue 2026-12-16 01:02:03 +0330',
    requires: [LONG + '.target', 'basic.target'], wants: [LONG + '.service'],
    after: [LONG + '.service'], before: [], conflicts: [LONG + '.service'],
    triggeredBy: [LONG + '.timer'], triggers: [],
    dependencies: [LONG + '.service', LONG + '.socket'],
    reverseDependencies: [LONG + '.service'],
  }),
  unitFile: async () => ({ text: '[Unit]\nDescription=' + LONG + '\nExecStart=' + PATH +
    ' --option=' + LONG + '\n', error: '' }),
  journal: async () => ({ lines: [LONG + ' ' + PATH, 'short line'], error: '' }),
  plan: async (scope, name, action) => ({
    planId: 'stub-plan', blocked: '',
    summary: action + ' ' + name + ' ' + LONG,
    display: '/usr/bin/systemctl ' + action + ' ' + name + ' ' + PATH,
    needsAdmin: scope === 'system', warnings: [LONG + ' ' + PATH],
  }),
  execute: async () => ({ ok: true }),
  audit: async () => ({ entries: [
    { at: Date.now(), scope: 'system', unit: LONG + '.service', action: 'restart',
      ok: false, detail: LONG + ' ' + PATH },
    { at: Date.now() - 60000, scope: 'user', unit: 'daily-backup.timer',
      action: 'start', ok: true, detail: 'done' },
  ] }),
  exportReport: async () => ({ ok: true, path: PATH, count: 1234567 }),
  meta: async () => ({}),
});
