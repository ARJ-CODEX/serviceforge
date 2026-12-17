'use strict';
/* ServiceForge renderer. Sandboxed; all system access via window.serviceForge. */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const VIEWS = [
  ['dashboard', 'Dashboard', 'Failed units and health at a glance'],
  ['units', 'Units', 'Services, sockets, timers, mounts, targets'],
  ['timers', 'Timers', 'Next and last runs with countdowns'],
  ['failed', 'Failed', 'Units that need attention'],
  ['audit', 'Audit log', 'Every action attempted from this app'],
  ['guide', 'Guide', 'How ServiceForge works'],
  ['support', 'Support / Pro', 'Sponsor and Pro path'],
];
let view = 'dashboard';
let scope = 'system';
let unitsCache = { system: null, user: null };
let timersCache = { system: null, user: null };
let filters = { query: '', type: 'all', state: 'all', enabled: 'all', sort: 'failed-first' };
let autoRefreshSec = 0;
let autoTimer = null;
let countdownTimer = null;
let detailState = null; // {scope, unit, returnView}
let modalOpen = false;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), 4200);
}
function loading(label) {
  return `<div class="loading"><div class="spinner"></div><span>${esc(label)}</span></div>`;
}
function statePill(u) {
  const cls = u.active === 'active' ? 'ok' : u.active === 'failed' ? 'bad'
    : u.active === 'activating' || u.active === 'deactivating' ? 'warn' : 'dim';
  return `<span class="pill ${cls}">${esc(u.active)}</span>`;
}
function enabledPill(u) {
  const cls = /^enabled/.test(u.enabled) ? 'ok' : u.enabled === 'masked' ? 'bad'
    : u.enabled === 'disabled' ? 'warn' : 'dim';
  return `<span class="pill ${cls}">${esc(u.enabled)}</span>`;
}

function buildNav() {
  $('#nav').innerHTML = VIEWS.map(([id, label]) =>
    `<button class="nav-item ${view === id && !detailState ? 'active' : ''}" data-view="${id}">
       <span class="dot"></span>${esc(label)}</button>`).join('');
  document.querySelectorAll('.nav-item').forEach(b =>
    b.addEventListener('click', () => navigate(b.dataset.view)));
}
function setTitle() {
  const v = VIEWS.find(x => x[0] === view);
  $('#viewTitle').textContent = detailState ? 'Unit detail' : v[1];
  $('#viewSub').textContent = detailState
    ? `${detailState.unit} · ${detailState.scope} scope` : v[2];
}
function navigate(next) {
  view = next;
  detailState = null;
  stopAutoRefresh();
  stopCountdown();
  closeDrawer();
  buildNav(); setTitle();
  render();
}
function closeDrawer() {
  $('#drawer').classList.remove('open');
  $('#scrim').hidden = true;
}
$('#menuBtn').addEventListener('click', () => {
  const open = $('#drawer').classList.toggle('open');
  $('#scrim').hidden = !open;
});
$('#scrim').addEventListener('click', closeDrawer);
$('#reduceMotion').addEventListener('change', e =>
  document.body.classList.toggle('reduced-motion', e.target.checked));
$('#refreshBtn').addEventListener('click', () => {
  unitsCache = { system: null, user: null };
  timersCache = { system: null, user: null };
  render(true);
  toast('Refreshing unit data.');
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (modalOpen) closeModal();
    else if (detailState) navigate(detailState.returnView || 'units');
    else closeDrawer();
  }
});

/* ---------- data ---------- */
async function getUnits(sc, force) {
  if (!force && unitsCache[sc]) return unitsCache[sc];
  const data = await window.serviceForge.units(sc);
  unitsCache[sc] = data;
  return data;
}
async function getTimers(sc, force) {
  if (!force && timersCache[sc]) return timersCache[sc];
  const data = await window.serviceForge.timers(sc);
  timersCache[sc] = data;
  return data;
}
function filterUnits(units) {
  const q = filters.query.trim().toLowerCase();
  const rows = units.filter(u => {
    if (filters.type !== 'all' && u.type !== filters.type) return false;
    if (filters.state !== 'all' && u.active !== filters.state) return false;
    if (filters.enabled !== 'all') {
      if (filters.enabled === 'enabled' && !/^enabled/.test(u.enabled)) return false;
      if (filters.enabled === 'disabled' && u.enabled !== 'disabled') return false;
      if (filters.enabled === 'static' && u.enabled !== 'static') return false;
      if (filters.enabled === 'masked' && u.enabled !== 'masked') return false;
      if (filters.enabled === 'other' &&
        /^(enabled|disabled|static|masked)/.test(u.enabled)) return false;
    }
    if (q && !u.unit.toLowerCase().includes(q) &&
      !(u.description || '').toLowerCase().includes(q)) return false;
    return true;
  });
  const byName = (a, b) => a.unit.localeCompare(b.unit);
  if (filters.sort === 'name') rows.sort(byName);
  else if (filters.sort === 'name-desc') rows.sort((a, b) => byName(b, a));
  else if (filters.sort === 'state') rows.sort((a, b) =>
    a.active.localeCompare(b.active) || byName(a, b));
  else if (filters.sort === 'type') rows.sort((a, b) =>
    a.type.localeCompare(b.type) || byName(a, b));
  else rows.sort((a, b) =>
    (a.active === 'failed' ? 0 : 1) - (b.active === 'failed' ? 0 : 1) ||
    (a.active === 'active' ? 0 : 1) - (b.active === 'active' ? 0 : 1) ||
    byName(a, b));
  return rows;
}
function countdownText(ms) {
  if (!ms) return '';
  let diff = Math.round((ms - Date.now()) / 1000);
  const past = diff < 0;
  diff = Math.abs(diff);
  const d = Math.floor(diff / 86400), h = Math.floor(diff % 86400 / 3600),
    m = Math.floor(diff % 3600 / 60), s = diff % 60;
  const body = d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
  return past ? `${body} ago` : `in ${body}`;
}

/* ---------- views ---------- */
async function render(force) {
  const c = $('#content');
  try {
    if (detailState) return await renderDetail(c);
    if (view === 'dashboard') return await renderDashboard(c, force);
    if (view === 'units') return await renderUnits(c, force);
    if (view === 'timers') return await renderTimers(c, force);
    if (view === 'failed') return await renderFailed(c, force);
    if (view === 'audit') return await renderAudit(c);
    if (view === 'guide') return renderGuide(c);
    if (view === 'support') return renderSupport(c);
  } catch (e) {
    c.innerHTML = `<div class="card"><h3>Something went wrong</h3>
      <p>${esc(e.message || e)}</p>
      <button class="btn" onclick="location.reload()">Reload</button></div>`;
  }
}

async function renderDashboard(c, force) {
  c.innerHTML = loading('Reading units from the system…');
  const [sys, usr, timers] = await Promise.all([
    getUnits('system', force), getUnits('user', force), getTimers('system', force)]);
  if (view !== 'dashboard' || detailState) return;
  const card = (title, data, sc) => `
    <div class="card"><h3>${title}</h3>
      ${data.error ? `<p class="sub">${esc(data.error)}</p>` : `
      <div class="stat-num ${data.summary.failed ? 'bad' : ''}">${data.summary.failed}</div>
      <p class="sub">failed of ${data.summary.total} units ·
        ${data.summary.active} active · ${data.summary.enabled} enabled ·
        ${data.summary.masked} masked</p>
      <p class="sub">${Object.entries(data.summary.byType)
        .map(([t, n]) => `${n} ${t}s`).join(' · ')}</p>
      <button class="btn small ghost" data-open-scope="${sc}">Explore ${sc} units</button>`}
    </div>`;
  const failed = [...sys.units, ...usr.units].filter(u => u.active === 'failed');
  const nextTimers = timers.timers.filter(t => t.nextMs).slice(0, 5);
  c.innerHTML = `
    <div class="grid" id="dashCards">
      ${card('System scope', sys, 'system')}
      ${card('User scope', usr, 'user')}
      <div class="card"><h3>Next timers</h3>
        ${nextTimers.length ? nextTimers.map(t => `
          <p class="sub"><button class="link-btn unit-name" data-detail="${esc(t.unit)}" data-detail-scope="system">${esc(t.unit)}</button>
          <span class="countdown" data-countdown="${t.nextMs}">${esc(countdownText(t.nextMs))}</span></p>`).join('')
        : '<p class="sub">No upcoming system timers are scheduled.</p>'}
        <button class="btn small ghost" data-goto="timers">All timers</button>
      </div>
    </div>
    <h3 class="section-title">Failed units ${failed.length ? `(${failed.length})` : ''}</h3>
    ${failed.length ? unitTable(failed, true)
      : '<div class="card"><p class="sub">No failed units in either scope. The system is reporting a clean state.</p></div>'}`;
  wireCommon(c);
  startCountdown();
}

function unitTable(rows, showScope) {
  if (!rows.length) return '<div class="empty">No units match the current filters.</div>';
  return `<div class="table-wrap"><table>
    <thead><tr><th>Unit</th><th>Type</th>${showScope ? '<th>Scope</th>' : ''}
    <th>State</th><th>Sub</th><th>Enabled</th><th>Description</th></tr></thead>
    <tbody id="unitBody">${rows.map(u => `<tr>
      <td><button class="link-btn unit-name" data-detail="${esc(u.unit)}" data-detail-scope="${esc(u.scope)}">${esc(u.unit)}</button></td>
      <td>${esc(u.type)}</td>${showScope ? `<td>${esc(u.scope)}</td>` : ''}
      <td>${statePill(u)}</td><td>${esc(u.sub)}</td><td>${enabledPill(u)}</td>
      <td class="unit-desc">${esc(u.description || '—')}</td></tr>`).join('')}
    </tbody></table></div>`;
}

async function renderUnits(c, force) {
  c.innerHTML = `
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Scope">
        <button data-scope="system" class="${scope === 'system' ? 'active' : ''}">System</button>
        <button data-scope="user" class="${scope === 'user' ? 'active' : ''}">User</button>
      </div>
      <input type="search" id="q" class="grow" placeholder="Search name or description…"
        value="${esc(filters.query)}" aria-label="Search units">
      <select id="fType" aria-label="Unit type">
        ${['all', 'service', 'socket', 'timer', 'mount', 'target'].map(t =>
          `<option value="${t}" ${filters.type === t ? 'selected' : ''}>${t === 'all' ? 'All types' : t + 's'}</option>`).join('')}
      </select>
      <select id="fState" aria-label="Active state">
        ${['all', 'active', 'failed', 'inactive', 'activating'].map(t =>
          `<option value="${t}" ${filters.state === t ? 'selected' : ''}>${t === 'all' ? 'Any state' : t}</option>`).join('')}
      </select>
      <select id="fEnabled" aria-label="Enabled state">
        ${['all', 'enabled', 'disabled', 'static', 'masked', 'other'].map(t =>
          `<option value="${t}" ${filters.enabled === t ? 'selected' : ''}>${t === 'all' ? 'Any enabled state' : t}</option>`).join('')}
      </select>
      <select id="fSort" aria-label="Sort">
        ${[['failed-first', 'Failed first'], ['name', 'Name A–Z'], ['name-desc', 'Name Z–A'],
           ['state', 'By state'], ['type', 'By type']].map(([v, l]) =>
          `<option value="${v}" ${filters.sort === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <select id="autoRefresh" aria-label="Auto-refresh">
        ${[[0, 'No auto-refresh'], [10, 'Every 10 s'], [30, 'Every 30 s'], [60, 'Every 60 s']]
          .map(([v, l]) => `<option value="${v}" ${autoRefreshSec === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <select id="exportFmt" aria-label="Export format">
        <option value="txt">Text report</option><option value="csv">CSV</option>
        <option value="json">JSON</option>
      </select>
      <button class="btn ghost" id="exportBtn">Export</button>
    </div>
    <div id="unitsArea">${loading('Reading units…')}</div>`;
  c.querySelectorAll('[data-scope]').forEach(b => b.addEventListener('click', () => {
    scope = b.dataset.scope;
    renderUnits(c, false);
  }));
  const applyFilters = () => drawUnitRows(c);
  $('#q').addEventListener('input', e => { filters.query = e.target.value; applyFilters(); });
  $('#fType').addEventListener('change', e => { filters.type = e.target.value; applyFilters(); });
  $('#fState').addEventListener('change', e => { filters.state = e.target.value; applyFilters(); });
  $('#fEnabled').addEventListener('change', e => { filters.enabled = e.target.value; applyFilters(); });
  $('#fSort').addEventListener('change', e => { filters.sort = e.target.value; applyFilters(); });
  $('#autoRefresh').addEventListener('change', e => {
    autoRefreshSec = Number(e.target.value) || 0;
    startAutoRefresh(c);
    toast(autoRefreshSec ? `Auto-refresh every ${autoRefreshSec} seconds.` : 'Auto-refresh off.');
  });
  $('#exportBtn').addEventListener('click', async () => {
    try {
      const r = await window.serviceForge.exportReport(scope, $('#exportFmt').value);
      toast(r.ok ? `Exported ${r.count} units to ${r.path}` : 'Export cancelled.');
    } catch (e) { toast(`Export failed: ${e.message || e}`); }
  });
  const data = await getUnits(scope, force);
  if (view !== 'units' || detailState) return;
  drawUnitRows(c, data);
  startAutoRefresh(c);
}
/* Auto-refresh rerenders must not destroy keyboard focus on a unit button:
   capture its identity before rebuilding and restore it afterwards. */
function captureUnitFocus(area) {
  const a = document.activeElement;
  if (!a || !area.contains(a) || !a.dataset || !a.dataset.detail) return null;
  return { unit: a.dataset.detail, scope: a.dataset.detailScope || '' };
}
function restoreUnitFocus(area, saved) {
  if (!saved) return;
  const next = [...area.querySelectorAll('[data-detail]')]
    .find(b => b.dataset.detail === saved.unit && (b.dataset.detailScope || '') === saved.scope);
  if (next) next.focus({ preventScroll: true });
}
function drawUnitRows(c, data) {
  data = data || unitsCache[scope];
  const area = $('#unitsArea');
  if (!area || !data) return;
  if (data.error) {
    delete area.dataset.sig;
    area.innerHTML = `<div class="card"><h3>${esc(scope)} scope unavailable</h3>
      <p class="sub">${esc(data.error)}</p></div>`;
    return;
  }
  const savedFocus = captureUnitFocus(area);
  const rows = filterUnits(data.units);
  const html = `<p class="result-count">${rows.length} of ${data.units.length} ${esc(scope)} units ·
    ${data.summary.failed} failed · ${data.summary.active} active</p>` + unitTable(rows, false);
  if (area.dataset.sig === html) return; // unchanged: keep DOM and focus
  area.dataset.sig = html;
  area.innerHTML = html;
  wireCommon(area);
  restoreUnitFocus(area, savedFocus);
}
function startAutoRefresh(c) {
  stopAutoRefresh();
  if (!autoRefreshSec) return;
  autoTimer = setInterval(async () => {
    if (view !== 'units' || detailState || modalOpen || document.hidden) return;
    unitsCache[scope] = null;
    const data = await getUnits(scope, true);
    if (view === 'units' && !detailState) drawUnitRows(c, data);
  }, autoRefreshSec * 1000);
}
function stopAutoRefresh() {
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
}
function startCountdown() {
  stopCountdown();
  countdownTimer = setInterval(() => {
    document.querySelectorAll('[data-countdown]').forEach(el => {
      el.textContent = countdownText(Number(el.dataset.countdown));
    });
  }, 1000);
}
function stopCountdown() {
  if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
}

async function renderTimers(c, force) {
  c.innerHTML = `
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Scope">
        <button data-scope="system" class="${scope === 'system' ? 'active' : ''}">System</button>
        <button data-scope="user" class="${scope === 'user' ? 'active' : ''}">User</button>
      </div>
      <span class="result-count">Countdowns update every second.</span>
    </div>
    <div id="timerArea">${loading('Reading timers…')}</div>`;
  c.querySelectorAll('[data-scope]').forEach(b => b.addEventListener('click', () => {
    scope = b.dataset.scope;
    renderTimers(c, false);
  }));
  const data = await getTimers(scope, force);
  if (view !== 'timers' || detailState) return;
  const area = $('#timerArea');
  if (data.error) {
    area.innerHTML = `<div class="card"><p class="sub">${esc(data.error)}</p></div>`;
    return;
  }
  area.innerHTML = data.timers.length ? `<div class="table-wrap"><table>
    <thead><tr><th>Timer</th><th>Next run</th><th>Countdown</th><th>Last run</th>
    <th>Activates</th><th>State</th><th>Enabled</th></tr></thead>
    <tbody id="timerBody">${data.timers.map(t => `<tr>
      <td><button class="link-btn unit-name" data-detail="${esc(t.unit)}" data-detail-scope="${esc(scope)}">${esc(t.unit)}</button>
        <div class="unit-desc">${esc(t.description || '')}</div></td>
      <td>${esc(t.next || '—')}</td>
      <td class="countdown" ${t.nextMs ? `data-countdown="${t.nextMs}"` : ''}>${esc(countdownText(t.nextMs) || '—')}</td>
      <td>${esc(t.last || '—')}${t.lastMs ? `<div class="unit-desc">${esc(countdownText(t.lastMs))}</div>` : ''}</td>
      <td class="unit-name">${esc(t.activates || '—')}</td>
      <td>${statePill(t)}</td><td>${enabledPill(t)}</td></tr>`).join('')}
    </tbody></table></div>`
    : '<div class="empty" id="timerBody">No timers in this scope.</div>';
  wireCommon(area);
  startCountdown();
}

async function renderFailed(c, force) {
  c.innerHTML = loading('Checking both scopes for failures…');
  const [sys, usr] = await Promise.all([getUnits('system', force), getUnits('user', force)]);
  if (view !== 'failed' || detailState) return;
  const failed = [...sys.units, ...usr.units].filter(u => u.active === 'failed');
  c.innerHTML = `<div id="failedBody">
    ${failed.length ? `
      <p class="result-count">${failed.length} failed unit${failed.length === 1 ? '' : 's'}.
      Open a unit to read its journal before restarting; a restart suggestion is
      offered on each detail page.</p>${unitTable(failed, true)}`
      : `<div class="card"><h3>No failed units</h3>
         <p class="sub">Both scopes report a clean state right now.</p></div>`}
    ${usr.error ? `<p class="result-count">${esc(usr.error)}</p>` : ''}
  </div>`;
  wireCommon(c);
}

async function renderAudit(c) {
  c.innerHTML = loading('Reading the local audit log…');
  const { entries } = await window.serviceForge.audit();
  if (view !== 'audit' || detailState) return;
  c.innerHTML = entries.length ? `<div class="table-wrap"><table>
    <thead><tr><th>Time</th><th>Scope</th><th>Unit</th><th>Action</th><th>Result</th><th>Detail</th></tr></thead>
    <tbody id="auditBody">${entries.map(e => `<tr>
      <td>${esc(new Date(e.at).toLocaleString())}</td><td>${esc(e.scope)}</td>
      <td class="unit-name">${esc(e.unit)}</td><td>${esc(e.action)}</td>
      <td><span class="pill ${e.ok ? 'ok' : 'bad'}">${e.ok ? 'done' : 'failed'}</span></td>
      <td class="unit-desc">${esc(e.detail || '')}</td></tr>`).join('')}
    </tbody></table></div>`
    : '<div class="empty" id="auditBody">No actions have been attempted from ServiceForge yet.</div>';
}

function renderGuide(c) {
  c.innerHTML = `<div class="card guide">${(window.SF_GUIDE || [])
    .map(([t, b]) => `<h3>${esc(t)}</h3><p>${esc(b)}</p>`).join('')}</div>`;
}
function renderSupport(c) {
  c.innerHTML = `<div class="grid">
    <div class="card"><h3>ServiceForge is free</h3>
      <p class="sub">The full unit explorer, timers, failed-unit dashboard, journal
      viewer, and audit log are free. Nothing is locked behind a payment.</p></div>
    <div class="card"><h3>Pro / sponsor</h3>
      <p class="sub">A Pro and sponsor path is prepared. No checkout, wallet, or
      payment link is active until A.R.J publishes official details in an update.
      Never pay through a link that did not come from the official release.</p>
      <button class="btn ghost" disabled>Pro — coming with official details</button></div>
    <div class="card"><h3>Official source</h3>
      <p class="sub">ServiceForge by A.R.J. Official GitHub: github.com/ARJ-CODEX.
      Verified bug reporters may opt in to contributor credit; A.R.J remains owner.</p></div>
  </div>`;
}

/* ---------- detail ---------- */
function openDetail(sc, unit) {
  detailState = { scope: sc, unit, returnView: view };
  stopAutoRefresh(); stopCountdown();
  buildNav(); setTitle();
  render();
}
async function renderDetail(c) {
  const { scope: sc, unit } = detailState;
  c.innerHTML = loading(`Reading ${unit}…`);
  const d = await window.serviceForge.detail(sc, unit);
  if (!detailState || detailState.unit !== unit) return;
  const kv = (k, v) => v ? `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>` : '';
  const chips = (title, list) => list && list.length ? `
    <h3 class="section-title">${esc(title)} (${list.length})</h3>
    <div class="chips">${list.map(u =>
      `<button class="chip" data-detail="${esc(u)}" data-detail-scope="${esc(sc)}">${esc(u)}</button>`).join('')}</div>` : '';
  const actions = ['start', 'stop', 'restart', 'enable', 'disable', 'mask', 'unmask'];
  c.innerHTML = `<div id="detailPanel">
    <div class="detail-head">
      <button class="btn ghost" id="detailBack">← Back</button>
      <div class="detail-title">
        <h2>${esc(d.unit)}</h2>
        <p class="detail-desc">${esc(d.description || 'No description.')}</p>
        ${statePill(d)} ${enabledPill(d)}
        <span class="pill dim">${esc(d.type)}</span>
        <span class="pill dim">${esc(sc)} scope</span>
        ${d.essential ? '<span class="pill warn">essential — protected</span>' : ''}
      </div>
    </div>
    ${d.error ? `<div class="warn-box"><p>${esc(d.error)}</p></div>` : ''}
    ${d.active === 'failed' ? `<div class="warn-box">
      <p><strong>This unit has failed.</strong> Read its journal below first.
      If the cause is fixed, Restart is the usual next step.</p></div>` : ''}
    <dl class="kv">
      ${kv('Load state', d.load)}${kv('Active state', d.active)}${kv('Sub state', d.sub)}
      ${kv('Enabled state', d.enabled)}
      ${kv('Main PID', d.mainPid ? String(d.mainPid) : '')}
      ${kv('Memory', d.memory)}${kv('CPU time', d.cpu)}
      ${kv('Active since', d.since)}${kv('Inactive since', d.inactiveSince)}
      ${kv('Result', d.result)}${kv('Restarts', d.restarts ? String(d.restarts) : '')}
      ${kv('Exec exit status', d.execStatus)}
      ${kv('Runs as user', d.user)}${kv('Group', d.group)}
      ${kv('Working directory', d.workingDirectory)}
      ${kv('Unit file', d.fragmentPath)}${kv('Source', d.sourcePath)}
      ${kv('Next elapse', d.nextElapse)}${kv('Last trigger', d.lastTrigger)}
    </dl>
    <h3 class="section-title">Actions</h3>
    <p class="result-count">${sc === 'user'
      ? 'User units run directly after you confirm the exact plan.'
      : 'System units run only through the system administrator prompt after you confirm the exact plan.'}</p>
    <div class="row-actions">${actions.map(a =>
      `<button class="btn small ${a === 'stop' || a === 'mask' ? 'danger' : 'ghost'}"
        data-action="${a}">${a[0].toUpperCase() + a.slice(1)}</button>`).join('')}
    </div>
    ${chips('Requires', d.requires)}${chips('Wants', d.wants)}
    ${chips('After', d.after)}${chips('Before', d.before)}
    ${chips('Conflicts', d.conflicts)}
    ${chips('Triggered by', d.triggeredBy)}${chips('Triggers', d.triggers)}
    ${chips('All dependencies', d.dependencies)}
    ${chips('Reverse dependencies (needed by)', d.reverseDependencies)}
    <h3 class="section-title">Unit file (read-only)</h3>
    <button class="btn small ghost" id="showFile">Show unit file</button>
    <div id="fileArea"></div>
    <h3 class="section-title">Recent journal</h3>
    <div class="toolbar">
      <select id="journalLines" aria-label="Journal lines">
        <option value="40">40 lines</option><option value="80" selected>80 lines</option>
        <option value="200">200 lines</option>
      </select>
      <button class="btn small ghost" id="showJournal">Show journal</button>
    </div>
    <div id="journalArea"></div>
  </div>`;
  $('#detailBack').addEventListener('click', () =>
    navigate(detailState.returnView || 'units'));
  c.querySelectorAll('[data-action]').forEach(b =>
    b.addEventListener('click', () => confirmAction(sc, unit, b.dataset.action)));
  $('#showFile').addEventListener('click', async () => {
    $('#fileArea').innerHTML = loading('Reading unit file…');
    const r = await window.serviceForge.unitFile(sc, unit);
    $('#fileArea').innerHTML = r.text
      ? `<pre class="code" id="fileBox">${esc(r.text)}</pre>`
      : `<div class="warn-box" id="fileBox"><p>${esc(r.error)}</p></div>`;
  });
  $('#showJournal').addEventListener('click', async () => {
    $('#journalArea').innerHTML = loading('Reading journal…');
    const r = await window.serviceForge.journal(sc, unit, Number($('#journalLines').value));
    $('#journalArea').innerHTML = r.lines.length
      ? `<pre class="code" id="journalBox">${esc(r.lines.join('\n'))}</pre>`
      : `<div class="card" id="journalBox"><p class="sub">${esc(r.error ||
          'No journal entries for this unit.')}</p></div>`;
  });
  wireCommon(c);
  $('#content').scrollTop = 0;
}

/* ---------- confirmation modal ---------- */
function closeModal() {
  modalOpen = false;
  $('#modalRoot').innerHTML = '';
}
async function confirmAction(sc, unit, action) {
  let plan;
  try { plan = await window.serviceForge.plan(sc, unit, action); }
  catch (e) { toast(e.message || String(e)); return; }
  modalOpen = true;
  const root = $('#modalRoot');
  if (plan.blocked) {
    root.innerHTML = `<div class="modal-back"><div class="modal" role="alertdialog" aria-label="Action blocked">
      <h2>Action blocked</h2>
      <div class="warn-box"><p>${esc(plan.blocked)}</p></div>
      <div class="actions"><button class="btn" id="mCancel">Close</button></div>
    </div></div>`;
    $('#mCancel').addEventListener('click', closeModal);
    $('#mCancel').focus();
    return;
  }
  const isMask = action === 'mask';
  root.innerHTML = `<div class="modal-back"><div class="modal" role="alertdialog" aria-label="Confirm action">
    <h2>${esc(plan.summary)}</h2>
    <p>Exact command that will run (fixed arguments, no shell):</p>
    <div class="plan-box">${esc(plan.display)}</div>
    ${plan.needsAdmin ? '<p>The system administrator prompt will ask for approval. ServiceForge never sees your password.</p>' : ''}
    ${(plan.warnings || []).map(w => `<div class="warn-box"><p>${esc(w)}</p></div>`).join('')}
    ${isMask ? `<label class="ack-row"><input type="checkbox" id="maskAck">
      <span>I understand this unit will be completely blocked from starting until it is unmasked.</span></label>` : ''}
    <div class="actions">
      <button class="btn ghost" id="mCancel">Cancel</button>
      <button class="btn ${action === 'stop' || isMask ? 'danger' : ''}" id="mOk" ${isMask ? 'disabled' : ''}>
        ${esc(action[0].toUpperCase() + action.slice(1))} ${esc(unit)}</button>
    </div>
  </div></div>`;
  if (isMask) {
    $('#maskAck').addEventListener('change', e => { $('#mOk').disabled = !e.target.checked; });
  }
  $('#mCancel').addEventListener('click', closeModal);
  $('#mOk').addEventListener('click', async () => {
    const btn = $('#mOk');
    btn.disabled = true;
    btn.textContent = 'Working…';
    try {
      await window.serviceForge.execute(plan.planId);
      closeModal();
      unitsCache[sc] = null; timersCache[sc] = null;
      toast(`${action} ${unit}: done.`);
      render(true);
    } catch (e) {
      closeModal();
      toast(e.message || String(e));
    }
  });
  $('#mCancel').focus();
}

function wireCommon(root) {
  root.querySelectorAll('[data-detail]').forEach(b =>
    b.addEventListener('click', () =>
      openDetail(b.dataset.detailScope || scope, b.dataset.detail)));
  root.querySelectorAll('[data-open-scope]').forEach(b =>
    b.addEventListener('click', () => { scope = b.dataset.openScope; navigate('units'); }));
  root.querySelectorAll('[data-goto]').forEach(b =>
    b.addEventListener('click', () => navigate(b.dataset.goto)));
}

buildNav();
setTitle();
render();

/* ---------- Back law (2026-12-17) ----------
   Internal Back/navigation is immediate unless unsaved changes or a running
   operation would be lost; then a clear Keep/Discard (or Stay/Cancel)
   choice is shown. The renderer also reports dirty/running state to the
   main process, which asks Stay / Exit before the window closes. */
function backLawConfirm({ title, body, keepLabel = 'Keep editing', discardLabel = 'Discard' }) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', title);
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;' +
      'align-items:center;justify-content:center;padding:18px;box-sizing:border-box;' +
      'background:rgba(0,0,0,.72)';
    const card = document.createElement('div');
    card.style.cssText = 'box-sizing:border-box;width:min(440px,92vw);max-height:88vh;overflow:auto;' +
      'background:linear-gradient(160deg,#1c1a17,#0a0a0c 55%);color:#f5efe2;' +
      'border:1px solid #e8b33c;border-radius:16px;padding:22px;' +
      'box-shadow:0 18px 50px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.14);' +
      'font:15px/1.5 system-ui,sans-serif';
    const h = document.createElement('h2');
    h.textContent = title;
    h.style.cssText = 'margin:0 0 10px;font-size:19px;color:#ffd977;overflow-wrap:anywhere';
    const p = document.createElement('p');
    p.textContent = body;
    p.style.cssText = 'margin:0 0 18px;color:#e8e0cd;overflow-wrap:anywhere';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap';
    const keep = document.createElement('button');
    keep.type = 'button'; keep.textContent = keepLabel;
    keep.style.cssText = 'min-height:44px;padding:10px 18px;border-radius:10px;cursor:pointer;' +
      'background:transparent;color:#ffd977;border:1px solid #e8b33c;font:inherit;font-weight:600';
    const discard = document.createElement('button');
    discard.type = 'button'; discard.textContent = discardLabel;
    discard.style.cssText = 'min-height:44px;padding:10px 18px;border-radius:10px;cursor:pointer;' +
      'background:linear-gradient(160deg,#ff4d55,#b3001b);color:#fff;border:1px solid #ff8a90;' +
      'font:inherit;font-weight:700;box-shadow:inset 0 1px 0 rgba(255,255,255,.35)';
    const done = value => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(value);
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
    };
    document.addEventListener('keydown', onKey, true);
    keep.addEventListener('click', () => done(false));
    discard.addEventListener('click', () => done(true));
    overlay.addEventListener('click', e => { if (e.target === overlay) done(false); });
    row.append(keep, discard);
    card.append(h, p, row);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    keep.focus();
  });
}
let __backLawLastState = '';
function backLawReport(bridge, dirty, running, detail) {
  const state = { dirty: !!dirty, running: !!running, detail: detail || '' };
  const key = JSON.stringify(state);
  if (key === __backLawLastState) return;
  __backLawLastState = key;
  try {
    if (bridge && typeof bridge.reportExitState === 'function') bridge.reportExitState(state);
  } catch { /* main process also tracks running work itself */ }
}
function backLawWatch(bridge, check) {
  const tick = () => {
    try {
      const r = check() || {};
      backLawReport(bridge, r.dirty, r.running, r.detail);
    } catch { /* a transient DOM state must never break the app */ }
  };
  tick();
  setInterval(tick, 600);
}

backLawWatch(window.serviceForge, () => ({}));
