'use strict';
/* ServiceForge core: pure parsing/validation. No I/O, no shell. Owner: A.R.J. */

const UNIT_TYPES = ['service', 'socket', 'timer', 'mount', 'target'];
const ACTIONS = ['start', 'stop', 'restart', 'enable', 'disable', 'mask', 'unmask'];
const DESTRUCTIVE = ['stop', 'restart', 'disable', 'mask'];
/* Strict allowlist: systemd unit names. Letters, digits, and : _ . \ - @ only,
   must end in a known suffix, no leading dot/dash, no "..", bounded length.
   This rejects shell metacharacters, whitespace, slashes and traversal. */
const UNIT_RE = /^[A-Za-z0-9][A-Za-z0-9:_.\\@-]{0,200}\.(service|socket|timer|mount|target|path|slice|scope|device|swap|automount)$/;

function validateUnit(name) {
  if (typeof name !== 'string') return false;
  /* The root mount is the one real unit whose name starts with '-';
     without this it silently vanished from every list. */
  if (name === '-.mount') return true;
  if (name.length < 3 || name.length > 220) return false;
  if (name.includes('..') || name.includes('/') || name.includes('\0')) return false;
  if (/[\s;|&$`"'<>(){}\[\]!#*?~\n\r]/.test(name)) return false;
  return UNIT_RE.test(name);
}
function unitType(name) {
  const m = String(name || '').match(/\.([a-z]+)$/);
  return m ? m[1] : 'other';
}

/* Essential units: stopping/disabling/masking/restarting these can end the
   login session, break name resolution, logging or device handling. */
const ESSENTIAL_EXACT = new Set([
  'dbus.service', 'dbus.socket', 'systemd-journald.service',
  'systemd-journald.socket', 'systemd-journald-dev-log.socket',
  'systemd-udevd.service', 'systemd-udevd.socket', 'systemd-logind.service',
  'systemd-resolved.service', 'systemd-timesyncd.service',
  'NetworkManager.service', 'networking.service', 'polkit.service',
  'display-manager.service', 'gdm.service', 'gdm3.service', 'sddm.service',
  'lightdm.service', 'systemd-user-sessions.service', 'user@.service',
  'init.scope', '-.mount', 'sysinit.target', 'basic.target',
  'multi-user.target', 'graphical.target', 'sockets.target',
  'local-fs.target', 'systemd-remount-fs.service', 'getty.target',
  'default.target', 'shutdown.target', 'systemd-udevd-kernel.socket',
  'systemd-udevd-control.socket', 'systemd-journald-audit.socket',
  'systemd-networkd.service', 'systemd-networkd.socket',
]);
/* Starting (or restarting) these is itself the destructive act: poweroff,
   reboot, rescue/emergency mode, suspend/hibernate. The essential list
   above only blocks stop-style actions, so these need their own guard —
   otherwise "Start poweroff.target" shut the machine down. */
const NEVER_START = new Set([
  'poweroff.target', 'reboot.target', 'halt.target', 'kexec.target',
  'emergency.target', 'rescue.target', 'exit.target', 'final.target',
  'suspend.target', 'hibernate.target', 'hybrid-sleep.target',
  'suspend-then-hibernate.target', 'ctrl-alt-del.target',
  'factory-reset.target', 'systemd-poweroff.service',
  'systemd-reboot.service', 'systemd-halt.service', 'systemd-kexec.service',
  'systemd-suspend.service', 'systemd-hibernate.service',
  'systemd-hybrid-sleep.service', 'systemd-suspend-then-hibernate.service',
  /* Variants found in the second self-hunt: starting shutdown/umount/
     sleep targets performs the shutdown/unmount/suspend itself, and
     rescue/emergency .service units drop to a sulogin shell. */
  'shutdown.target', 'umount.target', 'sleep.target',
  'rescue.service', 'emergency.service', 'systemd-exit.service',
  'poweroff.service', 'reboot.service', 'halt.service', 'kexec.service',
  /* Userspace soft-reboot (systemd 254+): starting it kills the session
     exactly like reboot.target. The runlevelN targets are sysv-compat
     aliases of poweroff/rescue/multi-user/graphical/reboot, so a
     name-exact guard must list the aliases too or Start bypasses it. */
  'soft-reboot.target', 'systemd-soft-reboot.service',
  'runlevel0.target', 'runlevel1.target', 'runlevel2.target',
  'runlevel3.target', 'runlevel4.target', 'runlevel5.target',
  'runlevel6.target',
]);
const ESSENTIAL_PATTERNS = [
  /^user@\d+\.service$/, /^session-\d+\.scope$/, /^getty@.*\.service$/,
  /^serial-getty@.*\.service$/, /^systemd-fsck.*\.service$/,
];
function isEssential(name) {
  if (ESSENTIAL_EXACT.has(name)) return true;
  return ESSENTIAL_PATTERNS.some(re => re.test(name));
}
function actionBlocked(name, action) {
  if (!validateUnit(name)) return 'Invalid unit name.';
  if (!ACTIONS.includes(action)) return 'Invalid action.';
  if (NEVER_START.has(name) && ['start', 'restart'].includes(action)) {
    return `${name} is a system state-change unit. ${action} is blocked in ServiceForge because it would power off, reboot, suspend, or drop the machine into a rescue/emergency state. Use the system power controls if you truly need that.`;
  }
  if (isEssential(name) && unitType(name) === 'target' &&
      ['start', 'restart'].includes(action)) {
    return `${name} is an essential system target. ${action} is blocked in ServiceForge because starting core targets (multi-user, graphical, basic, sysinit, local-fs, sockets, default) can change the system state for many units at once.`;
  }
  if (isEssential(name) && DESTRUCTIVE.includes(action)) {
    return `${name} is an essential system unit. ${action} is blocked in ServiceForge because it can end the login session or break core system functions. Use a recovery console if you truly need to change it.`;
  }
  if (unitType(name) === 'target' && ['stop', 'mask', 'disable'].includes(action)) {
    return `${name} is a target. ${action} on targets is blocked in ServiceForge because it can take down many units at once.`;
  }
  if (unitType(name) === 'mount' && ['mask', 'disable', 'enable', 'unmask'].includes(action)) {
    return `${name} is a mount unit. ${action} is not offered for mounts; manage mounts through their configuration instead.`;
  }
  if (unitType(name) === 'target' && !['start', 'restart'].includes(action)) {
    return `${name} is a target. Only start and restart are offered for targets in ServiceForge.`;
  }
  if (!['service', 'socket', 'timer', 'mount', 'target'].includes(unitType(name))) {
    return `${name} is a ${unitType(name)} unit. Actions on this unit type are not offered in ServiceForge; it is shown for dependency context only.`;
  }
  return '';
}

/* systemctl list-units --all --no-legend --plain
   Columns: UNIT LOAD ACTIVE SUB DESCRIPTION... (description may be empty) */
/* State tokens come from systemctl, but a hostile or corrupted output
   must not smuggle formula/control payloads into the UI or exports. */
const STATE_RE = /^[A-Za-z][A-Za-z0-9_-]{0,40}$/;
function parseListUnits(text) {
  const rows = [];
  for (const line of String(text || '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const m = t.match(/^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+(.*))?$/);
    if (!m || !validateUnit(m[1])) continue;
    if (!STATE_RE.test(m[2]) || !STATE_RE.test(m[3]) || !STATE_RE.test(m[4])) continue;
    rows.push({
      unit: m[1], load: m[2], active: m[3], sub: m[4],
      description: sanitizeText(m[5] || '', 300), type: unitType(m[1]),
    });
  }
  return rows;
}
/* systemctl list-unit-files --no-legend --plain
   Columns: UNIT FILE STATE [VENDOR PRESET] */
function parseUnitFiles(text) {
  const map = {};
  for (const line of String(text || '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.split(/\s+/);
    if (parts.length < 2 || !validateUnit(parts[0])) continue;
    if (!STATE_RE.test(parts[1])) continue;
    map[parts[0]] = parts[1];
  }
  return map;
}
function mergeUnits(units, files, scope) {
  const byName = new Map();
  for (const u of units) {
    byName.set(u.unit, { ...u, scope, enabled: files[u.unit] || 'unknown' });
  }
  for (const [name, state] of Object.entries(files)) {
    if (byName.has(name)) continue;
    if (!UNIT_TYPES.includes(unitType(name))) continue;
    byName.set(name, {
      unit: name, load: 'not-loaded', active: 'inactive', sub: 'dead',
      description: '', type: unitType(name), scope, enabled: state,
    });
  }
  return [...byName.values()];
}

/* systemctl list-timers --all --no-legend --plain
   NEXT LEFT LAST PASSED UNIT ACTIVATES ; dates like
   "Wed 2026-12-16 17:08:42 UTC" or "-" placeholders. */
/* Timezone may be a name (UTC, IRST) or a numeric offset (+0330) depending
   on the zone; LEFT/PASSED are systemd timespans that can span several
   tokens ("1h 2min left", "2 days 3h ago"), so allow up to four tokens
   and let the following date anchor the match. */
const TIMER_DATE = String.raw`(?:[A-Z][a-z]{2} \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?: (?:[A-Z]{1,5}|[+-]\d{2}:?\d{2}))?|-)`;
function parseListTimers(text) {
  const rows = [];
  const re = new RegExp(
    `^(${TIMER_DATE})\\s+(\\S+(?: \\S+){0,3}?)\\s+(${TIMER_DATE})\\s+(\\S+(?: \\S+){0,3}?)\\s+(\\S+\\.timer)\\s+(\\S+)$`);
  for (const line of String(text || '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    let m = t.match(re);
    if (!m) {
      /* Fallback: token scan for the .timer token. */
      const parts = t.split(/\s+/);
      const idx = parts.findIndex(p => p.endsWith('.timer') && validateUnit(p));
      if (idx < 0) continue;
      rows.push({
        unit: parts[idx],
        activates: validateUnit(parts[idx + 1] || '') ? parts[idx + 1] : '',
        next: '', left: '', last: '', passed: '',
      });
      continue;
    }
    if (!validateUnit(m[5])) continue;
    rows.push({
      next: m[1] === '-' ? '' : m[1], left: m[2] === '-' ? '' : m[2],
      last: m[3] === '-' ? '' : m[3], passed: m[4] === '-' ? '' : m[4],
      unit: m[5], activates: validateUnit(m[6]) ? m[6] : '',
    });
  }
  return rows;
}

/* Parse a list-timers date ("Wed 2026-12-16 17:08:42 IRST").
   Date.parse returns NaN for many real zone abbreviations (IRST, MSK),
   which silently killed countdowns and next-run sorting. systemctl
   prints wall time in the local zone, so an unknown abbreviation is
   read as local wall time; UTC/GMT and numeric offsets are exact. */
function parseTimerDate(text) {
  const m = String(text || '').match(
    /^(?:[A-Z][a-z]{2} )?(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?: ([A-Z]{1,5}|[+-]\d{2}:?\d{2}))?$/);
  if (!m) return 0;
  const [, y, mo, d, h, mi, s, tz] = m;
  const parts = [y, mo, d, h, mi, s].map(Number);
  if (tz && /^[+-]/.test(tz)) {
    const off = tz.replace(':', '');
    const ms = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5]) -
      (off[0] === '-' ? -1 : 1) *
      (Number(off.slice(1, 3)) * 60 + Number(off.slice(3, 5))) * 60000;
    return Number.isFinite(ms) ? ms : 0;
  }
  if (tz === 'UTC' || tz === 'GMT' || tz === 'Z') {
    return Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5]);
  }
  const local = new Date(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5]);
  /* Reject rollover dates (month 13, day 99) instead of shifting them. */
  if (local.getFullYear() !== parts[0] || local.getMonth() !== parts[1] - 1 ||
      local.getDate() !== parts[2]) return 0;
  return local.getTime();
}

/* systemctl show <unit> -p A,B,C  => KEY=VALUE lines */
function parseShow(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const i = line.indexOf('=');
    if (i <= 0) continue;
    const key = line.slice(0, i).trim();
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key)) continue;
    out[key] = sanitizeText(line.slice(i + 1), 4000);
  }
  return out;
}
function splitUnits(value) {
  return String(value || '').split(/\s+/).filter(u => validateUnit(u)).slice(0, 200);
}
function parseDependencies(text, self) {
  const rows = [];
  for (const line of String(text || '').split('\n')) {
    const t = line.trim().replace(/^[●○*+\-│├└─\s]+/, '');
    if (validateUnit(t) && t !== self && !rows.includes(t)) rows.push(t);
    if (rows.length >= 200) break;
  }
  return rows;
}

/* Strip terminal control sequences and other control chars from text that
   will be shown read-only (unit files, journal). Keeps tab/newline. */
function sanitizeText(text, cap = 65536) {
  return String(text || '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .slice(0, cap)
    .replace(/[\uD800-\uDBFF]$/, ''); // never split a surrogate pair
}

function filterUnits(units, f = {}) {
  const q = String(f.query || '').trim().toLowerCase();
  let rows = units.filter(u => {
    if (f.type && f.type !== 'all' && u.type !== f.type) return false;
    if (f.state && f.state !== 'all' && u.active !== f.state) return false;
    if (f.enabled && f.enabled !== 'all') {
      if (f.enabled === 'enabled' && !/^enabled/.test(u.enabled)) return false;
      if (f.enabled === 'disabled' && u.enabled !== 'disabled') return false;
      if (f.enabled === 'static' && u.enabled !== 'static') return false;
      if (f.enabled === 'masked' && !/^masked/.test(u.enabled)) return false;
      if (f.enabled === 'other' && /^(enabled|disabled|static|masked)/.test(u.enabled)) return false; // masked-runtime counts as masked
    }
    if (q && !(u.unit.toLowerCase().includes(q) ||
      (u.description || '').toLowerCase().includes(q))) return false;
    return true;
  });
  const sort = f.sort || 'failed-first';
  const byName = (a, b) => a.unit.localeCompare(b.unit);
  if (sort === 'name') rows.sort(byName);
  else if (sort === 'name-desc') rows.sort((a, b) => byName(b, a));
  else if (sort === 'state') rows.sort((a, b) =>
    a.active.localeCompare(b.active) || byName(a, b));
  else if (sort === 'type') rows.sort((a, b) =>
    a.type.localeCompare(b.type) || byName(a, b));
  else rows.sort((a, b) =>
    (a.active === 'failed' ? 0 : 1) - (b.active === 'failed' ? 0 : 1) ||
    (a.active === 'active' ? 0 : 1) - (b.active === 'active' ? 0 : 1) ||
    byName(a, b));
  return rows;
}

function summarize(units) {
  const s = { total: units.length, active: 0, failed: 0, inactive: 0,
    enabled: 0, disabled: 0, static: 0, masked: 0, byType: {} };
  for (const u of units) {
    if (u.active === 'active') s.active++;
    else if (u.active === 'failed') s.failed++;
    else s.inactive++;
    if (/^enabled/.test(u.enabled)) s.enabled++;
    else if (u.enabled === 'disabled') s.disabled++;
    else if (u.enabled === 'static') s.static++;
    else if (/^masked/.test(u.enabled)) s.masked++; // masked + masked-runtime
    s.byType[u.type] = (s.byType[u.type] || 0) + 1;
  }
  return s;
}

function formatBytes(n) {
  n = Number(n);
  if (!Number.isFinite(n) || n <= 0) return '';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n >= 100 ? Math.round(n) : Math.round(n * 10) / 10} ${units[i]}`;
}
function formatCpuTime(nsec) {
  const n = Number(nsec);
  if (!Number.isFinite(n) || n <= 0) return '';
  const sec = n / 1e9;
  if (sec < 60) return `${Math.round(sec * 10) / 10} s CPU`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min ${Math.round(sec % 60)} s CPU`;
  return `${Math.floor(sec / 3600)} h ${Math.floor((sec % 3600) / 60)} min CPU`;
}
function countdown(targetMs, nowMs) {
  if (!targetMs) return '';
  let diff = Math.round((targetMs - nowMs) / 1000);
  const past = diff < 0;
  diff = Math.abs(diff);
  const d = Math.floor(diff / 86400), h = Math.floor(diff % 86400 / 3600),
    m = Math.floor(diff % 3600 / 60), s = diff % 60;
  const body = d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
  return past ? `${body} ago` : `in ${body}`;
}

/* Exact command plan shown before any change. Fixed argv, never a shell. */
function buildPlan(scope, unit, action) {
  const blocked = actionBlocked(unit, action);
  /* '--' before the unit: '-.mount' (root mount) is otherwise parsed by
     systemctl as an option cluster and fails with "invalid option". */
  const systemctlArgs = [...(scope === 'user' ? ['--user'] : []), action, '--', unit];
  /* Absolute path under pkexec: never let PATH decide which systemctl
     runs as root. The displayed plan matches the executed argv exactly. */
  const argv = scope === 'user'
    ? ['systemctl', ...systemctlArgs]
    : ['pkexec', '/usr/bin/systemctl', ...systemctlArgs];
  const warnings = [];
  if (action === 'mask') {
    warnings.push('Masking links the unit to /dev/null. It cannot be started manually or by dependencies until you unmask it. This is stronger than disable.');
  }
  if (action === 'stop' && unitType(unit) === 'socket') {
    warnings.push('Stopping a socket stops new activations through it; an already running service may keep running.');
  }
  if (action === 'disable') {
    warnings.push('Disable only removes start-at-boot links. A running unit keeps running until stopped.');
  }
  if (action === 'enable') {
    warnings.push('Enable creates start-at-boot links. It does not start the unit now.');
  }
  if ((action === 'stop' || action === 'restart') && unitType(unit) === 'mount') {
    warnings.push('Stopping or restarting a mount unmounts its filesystem. Open files and processes using it can fail or lose unsaved data.');
  }
  if ((action === 'start' || action === 'restart') && unitType(unit) === 'target') {
    warnings.push('Starting a target also starts the units it pulls in, which can change many services at once.');
  }
  const verb = ACTIONS.includes(action)
    ? action[0].toUpperCase() + action.slice(1) : 'Invalid action on';
  return {
    scope, unit, action, argv,
    display: argv.join(' '),
    needsAdmin: scope !== 'user',
    blocked,
    warnings,
    summary: `${verb} ${unit} (${scope} scope)` +
      (scope === 'user' ? '' : ' — administrator approval will be requested by the system prompt.'),
  };
}

function buildReport(units, meta = {}) {
  const s = summarize(units);
  const lines = [
    'ServiceForge unit report',
    `Generated: ${meta.generated || new Date().toISOString()}`,
    `Scope: ${meta.scope || 'system'}  Host: ${meta.host || ''}`,
    `Total: ${s.total}  Active: ${s.active}  Failed: ${s.failed}  Inactive/other: ${s.inactive}`,
    `Enabled: ${s.enabled}  Disabled: ${s.disabled}  Static: ${s.static}  Masked: ${s.masked}`,
    '',
    'UNIT\tTYPE\tLOAD\tACTIVE\tSUB\tENABLED\tDESCRIPTION',
  ];
  if (meta.warning) lines.push(`Warning: ${sanitizeText(String(meta.warning), 500).replace(/[\t\n\r]/g, ' ')}`);
  const cell = v => sanitizeText(String(v ?? ''), 500).replace(/[\t\n\r]/g, ' ');
  for (const u of units) {
    lines.push([u.unit, u.type, u.load, u.active, u.sub, u.enabled,
      u.description || ''].map(cell).join('\t'));
  }
  lines.push('', 'Generated by ServiceForge by A.R.J. Read-only report; no units were changed.');
  return lines.join('\n') + '\n';
}
function toCsv(units) {
  /* Quote every cell and neutralize spreadsheet formulas: a description
     starting with =, +, -, @ or a control char would otherwise execute
     as a formula when the export is opened in a spreadsheet. */
  const esc = v => {
    let s = sanitizeText(String(v ?? ''), 2000);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = [['unit', 'type', 'load', 'active', 'sub', 'enabled', 'scope', 'description']];
  for (const u of units) {
    rows.push([u.unit, u.type, u.load, u.active, u.sub, u.enabled, u.scope, u.description || '']);
  }
  return rows.map(r => r.map(esc).join(',')).join('\n') + '\n';
}

/* Read-back check after a confirmed action: systemctl exit 0 alone is
   not proof the requested state was reached (a service can fail right
   after start). Returns '' when the observed state matches the action,
   otherwise a plain warning. Oneshot services legitimately end
   inactive/exited with Result=success after start/restart. */
function verifyActionState(action, p = {}) {
  const active = String(p.ActiveState || '');
  const sub = String(p.SubState || '');
  const file = String(p.UnitFileState || '');
  const result = String(p.Result || '');
  if (!active && !file) return 'the result could not be verified by reading the unit state back';
  if (action === 'start' || action === 'restart') {
    if (['active', 'activating', 'reloading'].includes(active)) return '';
    if (active === 'inactive' && (sub === 'exited' || sub === 'dead') &&
        (result === 'success' || result === '')) return '';
    return `the unit is ${active || 'in an unknown state'} after ${action}, not active`;
  }
  if (action === 'stop') {
    if (['inactive', 'failed'].includes(active)) return '';
    return `the unit is still ${active || 'in an unknown state'} after stop`;
  }
  if (action === 'enable') {
    if (/^(enabled|linked|indirect)/.test(file)) return '';
    return `the unit file state is ${file || 'unknown'} after enable, not enabled`;
  }
  if (action === 'disable') {
    if (/^(disabled|static|masked|indirect)/.test(file)) return '';
    return `the unit file state is still ${file || 'unknown'} after disable`;
  }
  if (action === 'mask') {
    if (/^masked/.test(file)) return '';
    return `the unit file state is ${file || 'unknown'} after mask, not masked`;
  }
  if (action === 'unmask') {
    if (file && !/^masked/.test(file)) return '';
    return `the unit file state is still ${file || 'unknown'} after unmask`;
  }
  return '';
}

module.exports = {
  UNIT_TYPES, ACTIONS, DESTRUCTIVE, validateUnit, unitType, isEssential,
  actionBlocked, parseListUnits, parseUnitFiles, mergeUnits, parseListTimers,
  parseShow, splitUnits, parseDependencies, sanitizeText, filterUnits,
  summarize, formatBytes, formatCpuTime, countdown, buildPlan, buildReport, toCsv,
  parseTimerDate, verifyActionState,
};
