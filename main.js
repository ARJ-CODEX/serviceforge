'use strict';
/* ServiceForge main process. Owner: A.R.J.
   Narrow validated IPC, fixed-argv execFile (never a shell), timeouts,
   output caps, child cleanup on quit. System-scope changes go through
   pkexec only, after a single-use plan token confirmed in the UI. */
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const core = require('./core');

const children = new Set();
const plans = new Map();
let win = null;
let auditCache = null;

/* Test fixture: only when explicitly pointed at a marked directory under
   the temp dir or home. In fixture mode every external command resolves
   inside that directory, so seeded fake units can never touch the real
   system. Normal runs ignore this completely. */
function fixtureDir() {
  const dir = process.env.SERVICEFORGE_FIXTURE_DIR || '';
  if (!dir || !path.isAbsolute(dir)) return null;
  const roots = [os.tmpdir(), os.homedir()];
  if (!roots.some(r => dir === r || dir.startsWith(r + path.sep))) return null;
  try {
    if (!fs.existsSync(path.join(dir, '.serviceforge-fixture'))) return null;
  } catch { return null; }
  return dir;
}
function binPath(name) {
  const fx = fixtureDir();
  if (fx) return path.join(fx, name);
  return `/usr/bin/${name}`;
}

function run(name, args, timeoutMs = 20000, cap = 4_000_000) {
  return new Promise(resolve => {
    let out = '', err = '', done = false, child;
    try {
      child = spawn(binPath(name), args, {
        shell: false, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, SYSTEMD_COLORS: '0', SYSTEMD_URLIFY: '0', LC_ALL: 'C' },
      });
    } catch (e) { return resolve({ code: -1, out, err: String(e) }); }
    children.add(child);
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.stdout.on('data', d => { if (out.length < cap) out += d; });
    child.stderr.on('data', d => { if (err.length < 200_000) err += d; });
    child.on('error', e => finish(-1, String(e && e.message || e)));
    child.on('close', code => finish(code == null ? -1 : code));
    function finish(code, e) {
      if (done) return; done = true;
      clearTimeout(timer); children.delete(child);
      resolve({ code, out: out.slice(0, cap), err: e || err });
    }
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const scopeArgs = scope => (scope === 'user' ? ['--user'] : []);
const typeArgs = core.UNIT_TYPES.flatMap(t => ['--type', t]);

async function listUnits(scope) {
  const [units, files] = await Promise.all([
    run('systemctl', [...scopeArgs(scope), 'list-units', '--all', '--no-legend', '--plain', ...typeArgs], 20000),
    run('systemctl', [...scopeArgs(scope), 'list-unit-files', '--no-legend', '--plain', ...typeArgs], 20000),
  ]);
  if (units.code !== 0 && !units.out) {
    return { scope, units: [], summary: core.summarize([]),
      error: scope === 'user'
        ? 'The user service manager is not reachable in this session. On a normal desktop login it is available; system scope still works.'
        : `Could not list units: ${core.sanitizeText(units.err, 300).trim() || 'systemctl failed'}` };
  }
  const merged = core.mergeUnits(
    core.parseListUnits(units.out), core.parseUnitFiles(files.out), scope);
  return { scope, units: merged, summary: core.summarize(merged), error: '' };
}

async function listTimers(scope) {
  const [timers, unitsRes] = await Promise.all([
    run('systemctl', [...scopeArgs(scope), 'list-timers', '--all', '--no-legend', '--plain'], 20000),
    listUnits(scope),
  ]);
  const byName = new Map(unitsRes.units.map(u => [u.unit, u]));
  const rows = core.parseListTimers(timers.out).map(t => ({
    ...t, scope,
    active: (byName.get(t.unit) || {}).active || 'inactive',
    enabled: (byName.get(t.unit) || {}).enabled || 'unknown',
    description: (byName.get(t.unit) || {}).description || '',
    nextMs: t.next ? Date.parse(t.next) || 0 : 0,
    lastMs: t.last ? Date.parse(t.last) || 0 : 0,
  }));
  /* Timers known from unit files but absent from list-timers still show. */
  for (const u of unitsRes.units) {
    if (u.type === 'timer' && !rows.some(r => r.unit === u.unit)) {
      rows.push({ unit: u.unit, activates: '', next: '', left: '', last: '',
        passed: '', scope, active: u.active, enabled: u.enabled,
        description: u.description, nextMs: 0, lastMs: 0 });
    }
  }
  rows.sort((a, b) => (a.nextMs || Infinity) - (b.nextMs || Infinity) ||
    a.unit.localeCompare(b.unit));
  return { scope, timers: rows, error: unitsRes.error || '' };
}

const SHOW_PROPS = [
  'Id', 'Description', 'LoadState', 'ActiveState', 'SubState', 'UnitFileState',
  'FragmentPath', 'SourcePath', 'MainPID', 'MemoryCurrent', 'CPUUsageNSec',
  'ActiveEnterTimestamp', 'InactiveEnterTimestamp', 'Requires', 'Wants',
  'After', 'Before', 'Conflicts', 'TriggeredBy', 'Triggers',
  'NextElapseUSecRealtime', 'LastTriggerUSec', 'Result', 'NRestarts',
  'ExecMainStatus', 'User', 'Group', 'WorkingDirectory',
];
async function unitDetail(scope, unit) {
  if (!core.validateUnit(unit)) throw new Error('Invalid unit name');
  const [show, rev, fwd] = await Promise.all([
    run('systemctl', [...scopeArgs(scope), 'show', unit, '-p', SHOW_PROPS.join(',')], 15000),
    run('systemctl', [...scopeArgs(scope), 'list-dependencies', '--reverse', '--plain', '--no-legend', unit], 15000),
    run('systemctl', [...scopeArgs(scope), 'list-dependencies', '--plain', '--no-legend', unit], 15000),
  ]);
  const p = core.parseShow(show.out);
  const num = v => (v && v !== '[not set]' && Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    scope, unit, type: core.unitType(unit),
    description: p.Description || '', load: p.LoadState || '',
    active: p.ActiveState || '', sub: p.SubState || '',
    enabled: p.UnitFileState || 'unknown',
    fragmentPath: p.FragmentPath || '', sourcePath: p.SourcePath || '',
    mainPid: num(p.MainPID),
    memory: core.formatBytes(num(p.MemoryCurrent)),
    cpu: core.formatCpuTime(num(p.CPUUsageNSec)),
    since: p.ActiveEnterTimestamp || '', inactiveSince: p.InactiveEnterTimestamp || '',
    result: p.Result || '', restarts: num(p.NRestarts),
    execStatus: p.ExecMainStatus || '', user: p.User || '', group: p.Group || '',
    workingDirectory: p.WorkingDirectory || '',
    nextElapse: p.NextElapseUSecRealtime || '', lastTrigger: p.LastTriggerUSec || '',
    requires: core.splitUnits(p.Requires), wants: core.splitUnits(p.Wants),
    after: core.splitUnits(p.After), before: core.splitUnits(p.Before),
    conflicts: core.splitUnits(p.Conflicts),
    triggeredBy: core.splitUnits(p.TriggeredBy), triggers: core.splitUnits(p.Triggers),
    dependencies: core.parseDependencies(fwd.out, unit),
    reverseDependencies: core.parseDependencies(rev.out, unit),
    essential: core.isEssential(unit),
    error: show.code === 0 ? '' : core.sanitizeText(show.err, 300).trim(),
  };
}

async function unitFile(scope, unit) {
  if (!core.validateUnit(unit)) throw new Error('Invalid unit name');
  const r = await run('systemctl', [...scopeArgs(scope), 'cat', unit], 15000, 262144);
  if (r.code !== 0) {
    return { unit, text: '', error: core.sanitizeText(r.err, 300).trim() ||
      'No unit file is available for this unit (it may be generated or transient).' };
  }
  return { unit, text: core.sanitizeText(r.out, 131072), error: '' };
}

async function unitJournal(scope, unit, lines) {
  if (!core.validateUnit(unit)) throw new Error('Invalid unit name');
  const n = Math.min(200, Math.max(10, Number(lines) || 80));
  const args = [...scopeArgs(scope), '-u', unit, '-n', String(n),
    '--no-pager', '-o', 'short-iso'];
  const r = await run('journalctl', args, 20000, 524288);
  const text = core.sanitizeText(r.out, 262144).trim();
  return {
    unit, lines: text ? text.split('\n').slice(-n) : [],
    error: r.code === 0 ? '' :
      'Journal entries are not available for this unit in this session (permission or no entries).',
  };
}

/* ---- action plans + audit ---- */
function auditPath() { return path.join(app.getPath('userData'), 'audit.json'); }
async function loadAudit() {
  if (auditCache) return auditCache;
  try {
    const parsed = JSON.parse(await fsp.readFile(auditPath(), 'utf8'));
    auditCache = Array.isArray(parsed) ? parsed.slice(-500) : [];
  } catch { auditCache = []; }
  return auditCache;
}
async function recordAudit(entry) {
  const log = await loadAudit();
  log.push({ at: new Date().toISOString(), ...entry });
  auditCache = log.slice(-500);
  try {
    await fsp.mkdir(path.dirname(auditPath()), { recursive: true });
    await fsp.writeFile(auditPath(), JSON.stringify(auditCache, null, 2), 'utf8');
  } catch {}
  return auditCache;
}

function makePlan(scope, unit, action) {
  const plan = core.buildPlan(scope, unit, action);
  if (plan.blocked) return { ...plan, planId: '' };
  const planId = crypto.randomBytes(16).toString('hex');
  plans.set(planId, { scope, unit, action, expires: Date.now() + 5 * 60 * 1000 });
  return { ...plan, planId };
}

async function executePlan(planId) {
  const plan = plans.get(planId);
  plans.delete(planId);
  if (!plan || plan.expires < Date.now()) {
    throw new Error('This action plan expired. Review the action again.');
  }
  const { scope, unit, action } = plan;
  const blocked = core.actionBlocked(unit, action);
  if (blocked) throw new Error(blocked);
  let r;
  if (scope === 'user') {
    r = await run('systemctl', ['--user', action, unit], 60000);
  } else {
    if (!fixtureDir() && !fs.existsSync('/usr/bin/pkexec')) {
      const msg = 'Administrator approval tool (pkexec) is not installed on this system, so system-scope changes cannot be made from ServiceForge. Install policykit-1 or use a terminal.';
      await recordAudit({ scope, unit, action, ok: false, detail: msg });
      throw new Error(msg);
    }
    r = await run('pkexec', ['systemctl', action, unit], 120000);
  }
  const detail = core.sanitizeText(r.err || r.out, 500).trim();
  await recordAudit({ scope, unit, action, ok: r.code === 0,
    detail: r.code === 0 ? 'Completed.' : (detail || `Exit code ${r.code}`) });
  if (r.code !== 0) {
    throw new Error(scope === 'system' && (r.code === 126 || r.code === 127)
      ? 'Administrator approval was cancelled or denied. Nothing was changed.'
      : (detail.split('\n').slice(-2).join(' ') || `Action failed (exit ${r.code}).`));
  }
  return { ok: true, scope, unit, action };
}

async function exportReport(scope, format) {
  const { units } = await listUnits(scope);
  const fmt = ['txt', 'csv', 'json'].includes(format) ? format : 'txt';
  const body = fmt === 'csv' ? core.toCsv(units)
    : fmt === 'json' ? JSON.stringify({ generated: new Date().toISOString(),
        scope, host: os.hostname(), units }, null, 2) + '\n'
    : core.buildReport(units, { scope, host: os.hostname() });
  const testOut = process.env.SERVICEFORGE_EXPORT_PATH || '';
  if (testOut && fixtureDir()) {
    await fsp.writeFile(testOut, body, 'utf8');
    return { ok: true, path: testOut, count: units.length };
  }
  const res = await dialog.showSaveDialog(win, {
    title: 'Export unit report',
    defaultPath: `serviceforge-${scope}-units.${fmt}`,
    filters: [{ name: fmt.toUpperCase(), extensions: [fmt] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, cancelled: true };
  await fsp.writeFile(res.filePath, body, 'utf8');
  return { ok: true, path: res.filePath, count: units.length };
}

function guard(event) {
  const frame = event.senderFrame;
  if (!frame || !String(frame.url || '').startsWith('file://')) {
    throw new Error('Blocked sender');
  }
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => { guard(event); return fn(payload || {}); });
}
const normScope = s => (s === 'user' ? 'user' : 'system');
handle('svc:units', ({ scope }) => listUnits(normScope(scope)));
handle('svc:timers', ({ scope }) => listTimers(normScope(scope)));
handle('svc:detail', ({ scope, unit }) => unitDetail(normScope(scope), String(unit)));
handle('svc:unit-file', ({ scope, unit }) => unitFile(normScope(scope), String(unit)));
handle('svc:journal', ({ scope, unit, lines }) =>
  unitJournal(normScope(scope), String(unit), lines));
handle('svc:plan', ({ scope, unit, action }) =>
  makePlan(normScope(scope), String(unit), String(action)));
handle('svc:execute', ({ planId }) => executePlan(String(planId)));
handle('svc:audit', async () => ({ entries: [...(await loadAudit())].reverse() }));
handle('svc:export', ({ scope, format }) => exportReport(normScope(scope), String(format)));
handle('svc:meta', async () => ({
  host: os.hostname(), fixture: !!fixtureDir(),
  pkexec: !!fixtureDir() || fs.existsSync('/usr/bin/pkexec'),
}));

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 820, minWidth: 860, minHeight: 560,
    backgroundColor: '#0a0a0c', title: 'ServiceForge',
    icon: path.join(__dirname, 'icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      webSecurity: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));
  if (process.argv.includes('--smoke')) {
    win.webContents.on('console-message', (e, level, message) => {
      if (level >= 2) console.error('RENDERER ' + message);
    });
    runSmoke().catch(e => {
      console.error('SMOKE-FAIL ' + e.message); app.quit();
    });
  }
}

async function runSmoke() {
  await new Promise(r => win.webContents.once('did-finish-load', r));
  const js = code => win.webContents.executeJavaScript(code);
  const waitFor = async (expr, timeout = 45000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await js(`!!(${expr})`)) return true;
      await sleep(350);
    }
    return false;
  };
  const shot = async name => {
    const img = await win.webContents.capturePage();
    const dir = app.isPackaged ? os.tmpdir() : path.join(__dirname, 'docs');
    await fsp.writeFile(path.join(dir, name), img.toPNG()).catch(() => {});
  };
  const results = { fixture: !!fixtureDir() };
  results.dashboard = await waitFor(`document.querySelector('#dashCards')`);
  await sleep(1200);
  await shot(results.fixture ? 'screenshot-fixture.png' : 'screenshot.png');
  results.title = await js(`document.title`);
  results.overflow = await js(
    `document.documentElement.scrollWidth>document.documentElement.clientWidth`);

  if (process.env.SERVICEFORGE_SIMULATE === '1') {
    const clickView = async v => {
      await js(`document.querySelector('[data-view="${v}"]').click()`);
      await sleep(700);
    };
    /* Units: load, search, filter */
    await clickView('units');
    results.unitsLoaded = await waitFor(`document.querySelectorAll('#unitBody tr').length>0`);
    results.unitRows = await js(`document.querySelectorAll('#unitBody tr').length`);
    const searchTerm = results.fixture ? 'seeded' : 'dbus';
    await js(`{const s=document.querySelector('#q');s.value='${searchTerm}';s.dispatchEvent(new Event('input'));}`);
    await sleep(500);
    results.searchRows = await js(`document.querySelectorAll('#unitBody tr').length`);
    results.searchText = await js(`document.querySelector('#unitBody')?.textContent.slice(0,120)`);
    /* Open first detail */
    await js(`document.querySelector('#unitBody tr [data-detail]')?.click()`);
    results.detailLoaded = await waitFor(`document.querySelector('#detailPanel')`, 20000);
    await sleep(600);
    results.detailText = await js(
      `document.querySelector('#detailPanel')?.textContent.slice(0,300)`);
    await shot(results.fixture ? 'screenshot-detail-fixture.png' : 'screenshot-detail.png');
    /* Unit file + journal toggles */
    await js(`document.querySelector('#showFile')?.click()`);
    results.unitFileLoaded = await waitFor(
      `document.querySelector('#fileBox') && document.querySelector('#fileBox').textContent.length>10`, 20000);
    await js(`document.querySelector('#showJournal')?.click()`);
    results.journalLoaded = await waitFor(`document.querySelector('#journalBox')`, 20000);
    await js(`document.querySelector('#detailBack')?.click()`);
    await sleep(500);
    results.detailClosed = await js(`!document.querySelector('#detailPanel')`);

    if (results.fixture) {
      /* Full dummy user-service lifecycle through the real UI + plan flow. */
      await js(`{const s=document.querySelector('#q');s.value='';s.dispatchEvent(new Event('input'));}`);
      await js(`document.querySelector('[data-scope="user"]').click()`);
      await sleep(900);
      results.userRows = await js(`document.querySelectorAll('#unitBody tr').length`);
      const doAction = async (unit, action) => {
        await js(`{const s=document.querySelector('#q');s.value='${unit}';s.dispatchEvent(new Event('input'));}`);
        await sleep(400);
        await js(`document.querySelector('[data-detail="${unit}"]')?.click()`);
        await waitFor(`document.querySelector('#detailPanel')`, 15000);
        await sleep(400);
        await js(`document.querySelector('[data-action="${action}"]')?.click()`);
        const shown = await waitFor(`document.querySelector('#mOk')`, 15000);
        const planText = await js(
          `document.querySelector('.modal')?.textContent.slice(0,400)`);
        const maskBox = await js(`!!document.querySelector('#maskAck')`);
        if (maskBox) await js(`{const c=document.querySelector('#maskAck');c.checked=true;c.dispatchEvent(new Event('change'));}`);
        await js(`document.querySelector('#mOk')?.click()`);
        await sleep(1400);
        const toast = await js(`document.querySelector('#toast').textContent`);
        await js(`document.querySelector('#detailBack')?.click()`);
        await sleep(400);
        return { shown, planText, maskBox, toast };
      };
      results.actStart = await doAction('dummy.service', 'start');
      results.actStop = await doAction('dummy.service', 'stop');
      results.actEnable = await doAction('dummy.service', 'enable');
      results.actDisable = await doAction('dummy.service', 'disable');
      results.actMask = await doAction('dummy.service', 'mask');
      results.actUnmask = await doAction('dummy.service', 'unmask');
      /* System scope via fake pkexec (records argv, never touches real units) */
      await js(`document.querySelector('[data-scope="system"]').click()`);
      await sleep(900);
      results.actSystemRestart = await doAction('seeded.service', 'restart');
      /* Essential unit must be blocked with explanation, no confirm button */
      await js(`{const s=document.querySelector('#q');s.value='dbus.service';s.dispatchEvent(new Event('input'));}`);
      await sleep(400);
      await js(`document.querySelector('[data-detail="dbus.service"]')?.click()`);
      await waitFor(`document.querySelector('#detailPanel')`, 15000);
      await sleep(400);
      await js(`document.querySelector('[data-action="stop"]')?.click()`);
      await sleep(700);
      results.essentialBlockedText = await js(
        `document.querySelector('.modal')?.textContent.slice(0,400)`);
      results.essentialHasConfirm = await js(`!!document.querySelector('#mOk')`);
      await js(`document.querySelector('#mCancel')?.click()`);
      await sleep(400);
      await js(`document.querySelector('#detailBack')?.click()`);
      /* Export via fixture path */
      await js(`document.querySelector('#exportBtn').click()`);
      await sleep(1200);
      results.exportToast = await js(`document.querySelector('#toast').textContent`);
    }

    /* Timers, failed, audit, guide, support + rapid switching */
    await clickView('timers');
    results.timersLoaded = await waitFor(
      `document.querySelector('#timerBody') && document.querySelector('#timerBody').textContent.length>5`, 30000);
    results.timerRows = await js(`document.querySelectorAll('#timerBody tr').length`);
    await clickView('failed');
    results.failedLoaded = await waitFor(`document.querySelector('#failedBody')`, 30000);
    results.failedText = await js(
      `document.querySelector('#failedBody')?.textContent.slice(0,200)`);
    await clickView('audit');
    results.auditLoaded = await waitFor(`document.querySelector('#auditBody')`, 15000);
    results.auditRows = await js(`document.querySelectorAll('#auditBody tr').length`);
    for (const v of ['guide', 'support', 'dashboard', 'units', 'dashboard']) {
      await clickView(v);
    }
    results.backToDashboard = await waitFor(`document.querySelector('#dashCards')`, 30000);
    /* Narrow window overflow check */
    win.setSize(880, 600);
    await sleep(800);
    results.overflowNarrow = await js(
      `document.documentElement.scrollWidth>document.documentElement.clientWidth`);
    await shot(results.fixture ? 'screenshot-narrow-fixture.png' : 'screenshot-narrow.png');
    console.log('SIMULATE ' + JSON.stringify(results));
  } else {
    console.log('SMOKE ' + JSON.stringify(results));
  }
  app.quit();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    for (const c of children) { try { c.kill('SIGTERM'); } catch {} }
  });
}
