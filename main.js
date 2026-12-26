'use strict';
/* ServiceForge main process. Owner: A.R.J.
   Narrow validated IPC, fixed-argv execFile (never a shell), timeouts,
   output caps, child cleanup on quit. System-scope changes go through
   pkexec only, after a single-use plan token confirmed in the UI. */
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { installBackLaw, killChildrenAndWait, waitUntil } = require('./back-law');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { runProcess, killTree } = require('./proc');
const { writeFileAtomic, createAuditStore } = require('./store');
const core = require('./core');

const children = new Set();
const plans = new Map();
let win = null;

/* Test fixture: only when explicitly pointed at a marked directory under
   the temp dir or home. In fixture mode every external command resolves
   inside that directory, so seeded fake units can never touch the real
   system. Normal runs ignore this completely. */
function fixtureDir() {
  const dir = process.env.SERVICEFORGE_FIXTURE_DIR || '';
  if (!dir || !path.isAbsolute(dir)) return null;
  /* Canonicalize before the containment check and re-check afterwards:
     a lexical prefix test is bypassed by '..' segments and by a symlink
     inside home/tmp pointing at /proc, /sys, /dev or anywhere else. */
  let real;
  try { real = fs.realpathSync(path.resolve(dir)); } catch { return null; }
  const roots = [os.tmpdir(), os.homedir()].map(r => {
    try { return fs.realpathSync(r); } catch { return path.resolve(r); }
  });
  if (!roots.some(r => real === r || real.startsWith(r + path.sep))) return null;
  if (['/proc', '/sys', '/dev'].some(r => real === r || real.startsWith(r + path.sep))) return null;
  try {
    if (!fs.existsSync(path.join(real, '.serviceforge-fixture'))) return null;
  } catch { return null; }
  return real;
}
function binPath(name) {
  const fx = fixtureDir();
  if (fx) return path.join(fx, name);
  return `/usr/bin/${name}`;
}

/* Allowlisted child environment: inheriting the full environment would
   let DBUS_SYSTEM_BUS_ADDRESS / SYSTEMD_* / LD_* variables redirect
   systemctl to a fake bus or unit path while the UI claims to show the
   real system. Only session basics the tools genuinely need pass. */
function childEnv() {
  const keep = ['PATH', 'HOME', 'USER', 'LOGNAME', 'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS', 'DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY'];
  const env = {};
  for (const k of keep) if (process.env[k]) env[k] = process.env[k];
  return { ...env, SYSTEMD_COLORS: '0', SYSTEMD_URLIFY: '0', LC_ALL: 'C' };
}
function run(name, args, timeoutMs = 20000, cap = 4_000_000) {
  return runProcess(binPath(name), args, {
    timeoutMs, cap, children, env: childEnv(),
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
    const why = units.timedOut ? 'systemctl timed out'
      : units.missing ? 'systemctl was not found on this system'
      : core.sanitizeText(units.err, 300).trim() || 'systemctl failed';
    return { scope, units: [], summary: core.summarize([]), warning: '',
      error: scope === 'user'
        ? 'The user service manager is not reachable in this session. On a normal desktop login it is available; system scope still works.'
        : `Could not list units: ${why}` };
  }
  const merged = core.mergeUnits(
    core.parseListUnits(units.out), core.parseUnitFiles(files.out), scope);
  /* Partial data must never look complete: a failed unit-files query
     leaves every enabled state unknown, and a capped output truncates
     the list. Surface both as a warning beside the data. */
  const warnings = [];
  if (units.code !== 0) {
    warnings.push('The unit list query did not complete cleanly; the list may be incomplete.');
  }
  if (files.code !== 0) {
    warnings.push('Enabled states could not be read completely (list-unit-files failed), so some are shown as unknown.');
  }
  if (units.truncated || files.truncated) {
    warnings.push('The unit list was truncated at the output limit; some units may be missing.');
  }
  return { scope, units: merged, summary: core.summarize(merged),
    error: '', warning: warnings.join(' ') };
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
    nextMs: core.parseTimerDate(t.next),
    lastMs: core.parseTimerDate(t.last),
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
  /* A failed list-timers must not look like "no timer is scheduled":
     rows then come only from unit files, without next/last times. */
  const warnings = [];
  if (timers.code !== 0) {
    warnings.push('Timer schedules could not be read completely (list-timers failed); next and last run times may be missing.');
  }
  if (timers.truncated) {
    warnings.push('The timer list was truncated at the output limit; some timers may be missing.');
  }
  if (unitsRes.warning) warnings.push(unitsRes.warning);
  return { scope, timers: rows, error: unitsRes.error || '',
    warning: warnings.join(' ') };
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
    /* '--' before the unit so '-.mount' is not parsed as options. */
    run('systemctl', [...scopeArgs(scope), 'show', '-p', SHOW_PROPS.join(','), '--', unit], 15000),
    run('systemctl', [...scopeArgs(scope), 'list-dependencies', '--reverse', '--plain', '--no-legend', '--', unit], 15000),
    run('systemctl', [...scopeArgs(scope), 'list-dependencies', '--plain', '--no-legend', '--', unit], 15000),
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
    /* A failed/timed-out show with empty stderr must not render as a
       blank-but-complete unit; dependency failures are warnings, not
       silently empty lists. */
    error: show.code === 0 ? ''
      : (core.sanitizeText(show.err, 300).trim() ||
         (show.timedOut ? 'Reading this unit timed out.'
          : show.missing ? 'systemctl was not found on this system.'
          : 'Could not read this unit.')),
    warning: [
      (rev.code !== 0 || fwd.code !== 0)
        ? 'Dependency lists could not be read completely and may be missing entries.' : '',
      (show.truncated || rev.truncated || fwd.truncated)
        ? 'Unit detail output was truncated at the output limit.' : '',
    ].filter(Boolean).join(' '),
  };
}

async function unitFile(scope, unit) {
  if (!core.validateUnit(unit)) throw new Error('Invalid unit name');
  const r = await run('systemctl', [...scopeArgs(scope), 'cat', '--', unit], 15000, 262144);
  if (r.code !== 0 && !r.out) {
    return { unit, text: '', warning: '', error: core.sanitizeText(r.err, 300).trim() ||
      (r.timedOut ? 'Reading the unit file timed out.'
        : 'No unit file is available for this unit (it may be generated or transient).') };
  }
  const text = core.sanitizeText(r.out, 131072);
  return { unit, text, error: '',
    warning: (r.truncated || r.out.length > text.length || r.code !== 0)
      ? 'The unit file shown is truncated or incomplete.' : '' };
}

async function unitJournal(scope, unit, lines) {
  if (!core.validateUnit(unit)) throw new Error('Invalid unit name');
  const n = Math.min(200, Math.max(10, Math.floor(Number(lines)) || 80));
  const args = [...scopeArgs(scope), '-u', unit, '-n', String(n),
    '--no-pager', '-o', 'short-iso'];
  const r = await run('journalctl', args, 20000, 524288);
  const text = core.sanitizeText(r.out, 262144).trim();
  const journalLines = text ? text.split('\n').slice(-n) : [];
  return {
    unit, lines: journalLines,
    error: r.code === 0 || journalLines.length ? '' :
      (r.timedOut ? 'Reading the journal timed out.'
        : 'Journal entries are not available for this unit in this session (permission or no entries).'),
    warning: [
      r.truncated ? 'Journal output was truncated at the output limit.' : '',
      (r.code !== 0 && journalLines.length)
        ? 'The journal query did not complete cleanly; entries may be missing.' : '',
    ].filter(Boolean).join(' '),
  };
}

/* ---- action plans + audit ---- */
let auditStore = null;
function audit() {
  if (!auditStore) {
    auditStore = createAuditStore(path.join(app.getPath('userData'), 'audit.json'));
  }
  return auditStore;
}
/* Resolves true only when the entry is durably recorded; a failed audit
   write is reported to the user instead of silently claiming a log. */
function recordAudit(entry) { return audit().record(entry); }

function makePlan(scope, unit, action) {
  const plan = core.buildPlan(scope, unit, action);
  if (plan.blocked) return { ...plan, planId: '' };
  /* Prune expired plans and cap the map: a renderer loop must not grow
     main-process memory with single-use tokens that are never consumed. */
  const now = Date.now();
  for (const [id, p] of plans) if (p.expires < now) plans.delete(id);
  while (plans.size >= 50) plans.delete(plans.keys().next().value);
  const planId = crypto.randomBytes(16).toString('hex');
  plans.set(planId, { scope, unit, action, expires: Date.now() + 5 * 60 * 1000 });
  return { ...plan, planId };
}

let executeBusy = false;
async function executePlan(planId) {
  // Main-process job claim: concurrent start/stop/restart plans (even for
  // different units) are serialized by refusal, never raced. Claimed
  // before the plan is consumed so the refused plan can be retried.
  if (executeBusy) throw new Error('Another service action is already running. Wait for it to finish, then review this action again.');
  executeBusy = true;
  try { return await executePlanClaimed(planId); }
  finally { executeBusy = false; }
}
async function executePlanClaimed(planId) {
  const plan = plans.get(planId);
  plans.delete(planId);
  if (!plan || plan.expires < Date.now()) {
    throw new Error('This action plan expired. Review the action again.');
  }
  const { scope, unit, action } = plan;
  const blocked = core.actionBlocked(unit, action);
  if (blocked) {
    await recordAudit({ scope, unit, action, ok: false, detail: blocked });
    throw new Error(blocked);
  }
  let r;
  if (scope === 'user') {
    r = await run('systemctl', ['--user', action, '--', unit], 60000);
  } else {
    if (!fixtureDir() && !fs.existsSync('/usr/bin/pkexec')) {
      const msg = 'Administrator approval tool (pkexec) is not installed on this system, so system-scope changes cannot be made from ServiceForge. Install policykit-1 or use a terminal.';
      await recordAudit({ scope, unit, action, ok: false, detail: msg });
      throw new Error(msg);
    }
    r = await run('pkexec', ['/usr/bin/systemctl', action, '--', unit], 120000);
  }
  const detail = core.sanitizeText(r.err || r.out, 500).trim();
  if (r.timedOut) {
    /* A timeout is not proof of failure: the command was killed, but
       the unit may already have changed state. Say so plainly. */
    const msg = `The ${action} command for ${unit} timed out and was stopped. ` +
      'The unit may or may not have changed state; check its current state before retrying.';
    const auditRecorded = await recordAudit(
      { scope, unit, action, ok: false, detail: msg });
    throw new Error(auditRecorded ? msg
      : `${msg} (The audit log could not be written.)`);
  }
  if (r.code !== 0) {
    const base = r.missing
      ? 'The required system tool was not found on this system. Nothing was changed.'
      : scope === 'system' && (r.code === 126 || r.code === 127)
      ? 'Administrator approval was cancelled or denied. Nothing was changed.'
      : (detail.split('\n').slice(-2).join(' ') || `Action failed (exit ${r.code}).`);
    const auditRecorded = await recordAudit({ scope, unit, action,
      ok: false, detail: detail || base });
    throw new Error(auditRecorded ? base
      : `${base} (The audit log could not be written.)`);
  }
  /* Read-back verification: exit 0 alone does not prove the requested
     state was reached (a service can fail immediately after start). */
  let warning = '';
  try {
    const back = await run('systemctl',
      [...scopeArgs(scope), 'show', '-p',
       'ActiveState,SubState,UnitFileState,Result', '--', unit], 15000);
    warning = back.code === 0
      ? core.verifyActionState(action, core.parseShow(back.out))
      : 'the result could not be verified by reading the unit state back';
  } catch {
    warning = 'the result could not be verified by reading the unit state back';
  }
  const auditRecorded = await recordAudit({ scope, unit, action, ok: true,
    detail: warning ? `Completed, but ${warning}.` : 'Completed and verified.' });
  return { ok: true, scope, unit, action, auditRecorded, warning };
}

let exportBusy = false;
async function exportReport(scope, format) {
  /* Claim before the dialog: a double click must not open two save
     dialogs racing to write the same report. */
  if (exportBusy) throw new Error('An export is already in progress.');
  exportBusy = true;
  try { return await exportReportClaimed(scope, format); }
  finally { exportBusy = false; }
}
async function exportReportClaimed(scope, format) {
  const data = await listUnits(scope);
  if (data.error) {
    /* Never write an empty report and call it success. */
    throw new Error(`Cannot export: ${data.error}`);
  }
  const units = data.units;
  const fmt = ['txt', 'csv', 'json'].includes(format) ? format : 'txt';
  /* A partial/truncated list must not be exported as if complete:
     the warning travels inside txt/json and back to the toast. */
  const warning = data.warning || '';
  const body = fmt === 'csv' ? core.toCsv(units)
    : fmt === 'json' ? JSON.stringify({ generated: new Date().toISOString(),
        scope, host: os.hostname(), warning, units }, null, 2) + '\n'
    : core.buildReport(units, { scope, host: os.hostname(), warning });
  const testOut = process.env.SERVICEFORGE_EXPORT_PATH || '';
  const fxDir = fixtureDir();
  if (testOut && fxDir) {
    /* Canonicalize the parent before the containment check: a lexical
       prefix test is bypassed by a symlink inside the fixture pointing
       anywhere else on disk. */
    let realParent = null;
    try { realParent = fs.realpathSync(path.dirname(path.resolve(testOut))); }
    catch { realParent = null; }
    const base = path.basename(testOut);
    if (realParent && base && base !== '.' && base !== '..' &&
        (realParent === fxDir || realParent.startsWith(fxDir + path.sep))) {
      const dest = path.join(realParent, base);
      await writeFileAtomic(dest, body);
      return { ok: true, path: dest, count: units.length, warning };
    }
  }
  const res = await dialog.showSaveDialog(win, {
    title: 'Export unit report',
    defaultPath: `serviceforge-${scope}-units.${fmt}`,
    filters: [{ name: fmt.toUpperCase(), extensions: [fmt] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, cancelled: true };
  /* Atomic publish: a crash or full disk mid-export leaves any previous
     report intact instead of a truncated file claimed as success. */
  const written = await writeFileAtomic(res.filePath, body);
  return { ok: true, path: written, count: units.length, warning };
}

/* Only this app's own index.html may call IPC — any other file:// page
   (or a navigated frame) is blocked, not just non-file senders. */
const INDEX_URL = require('url').pathToFileURL(
  path.join(__dirname, 'index.html')).href;
function guard(event) {
  const frame = event && event.senderFrame;
  if (!frame || frame.url !== INDEX_URL) {
    throw new Error('Blocked sender');
  }
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => {
    guard(event);
    return fn(payload && typeof payload === 'object' ? payload : {});
  });
}
/* Strict scope: an unknown scope must never silently become system
   scope, where a confirmed action would run through pkexec. */
const normScope = s => {
  if (s === 'user' || s === 'system') return s;
  throw new Error('Invalid scope');
};
handle('svc:units', ({ scope }) => listUnits(normScope(scope)));
handle('svc:timers', ({ scope }) => listTimers(normScope(scope)));
handle('svc:detail', ({ scope, unit }) => unitDetail(normScope(scope), String(unit)));
handle('svc:unit-file', ({ scope, unit }) => unitFile(normScope(scope), String(unit)));
handle('svc:journal', ({ scope, unit, lines }) =>
  unitJournal(normScope(scope), String(unit), lines));
handle('svc:plan', ({ scope, unit, action }) =>
  makePlan(normScope(scope), String(unit), String(action)));
handle('svc:execute', ({ planId }) => backLawTrack(() => executePlan(String(planId))));
handle('svc:audit', async () => ({ entries: (await audit().entries()).reverse() }));
handle('svc:export', ({ scope, format }) => exportReport(normScope(scope), String(format)));
handle('svc:meta', async () => ({
  host: os.hostname(), fixture: !!fixtureDir(),
  pkexec: !!fixtureDir() || fs.existsSync('/usr/bin/pkexec'),
}));

/* Back law (2026-12-17): closing the window asks Stay / Exit first,
   with stronger wording while work is running; a confirmed exit runs
   cleanup and waits for it, leaving no zombie processes. */
let backLawBusy = 0;
function backLawTrack(fn) {
  backLawBusy++;
  return Promise.resolve().then(fn).finally(() => { backLawBusy--; });
}
const backLaw = installBackLaw({
  app, dialog, ipcMain, appName: 'ServiceForge', guardSender: guard,
  runningDetail: 'A service action is running. Exiting will stop the action command; the service itself may already have changed state.',
  getRunning: () => backLawBusy > 0,
  cleanup: async () => {
    await killChildrenAndWait(children);
  },
});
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
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (['https://github.com/ARJ-CODEX', 'https://arj-apps.pages.dev', 'https://arj-donate.pages.dev'].includes(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('will-attach-webview', e => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler(
    (_wc, _permission, callback) => callback(false));
  backLaw.guard(win);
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
    for (const c of children) killTree(c, 'SIGKILL');
  });
}
