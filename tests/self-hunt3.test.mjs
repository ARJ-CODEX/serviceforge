import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');

/* Qwen fresh2 DO NOT SEND blocker: the name-exact NEVER_START guard missed
   the userspace soft-reboot units and the sysv runlevel alias targets, so
   Start on soft-reboot.target / runlevel6.target bypassed the advertised
   "power and state-change units cannot be started here" promise. */
test('self-hunt3: soft-reboot units cannot be started/restarted', () => {
  for (const u of ['soft-reboot.target', 'systemd-soft-reboot.service']) {
    assert.match(core.actionBlocked(u, 'start'), /blocked/, `${u} start`);
    assert.match(core.actionBlocked(u, 'restart'), /blocked/, `${u} restart`);
  }
});

test('self-hunt3: runlevel alias targets cannot be started/restarted', () => {
  for (let n = 0; n <= 6; n++) {
    const u = `runlevel${n}.target`;
    assert.match(core.actionBlocked(u, 'start'), /blocked/, `${u} start`);
    assert.match(core.actionBlocked(u, 'restart'), /blocked/, `${u} restart`);
  }
});

test('self-hunt3: ordinary units still start (no over-blocking)', () => {
  assert.equal(core.actionBlocked('custom.target', 'start'), '');
  assert.equal(core.actionBlocked('network.target', 'start'), '');
  assert.equal(core.actionBlocked('ssh.service', 'start'), '');
  assert.equal(core.actionBlocked('ssh.service', 'restart'), '');
});
