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
let modalExecuting = false;
let exporting = false;
let exportFmt = 'txt';
let renderSeq = 0; // stale-render guard: only the newest render may draw
let modalGen = 0; // invalidates a plan fetch when the modal is dismissed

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
  if (modalOpen && !modalExecuting) closeModal();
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
  if (e.key === 'Tab' && modalOpen) {
    const focusables = [...document.querySelectorAll(
      '#modalRoot button:not(:disabled), #modalRoot input:not(:disabled)')];
    if (focusables.length) {
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    }
    return;
  }
  if (e.key === 'Escape') {
    if (modalOpen) { if (!modalExecuting) closeModal(); }
    else if (detailState) navigate(detailState.returnView || 'units');
    else closeDrawer();
  }
});

/* ---------- data ---------- */
const unitsReqSeq = { system: 0, user: 0 };
const timersReqSeq = { system: 0, user: 0 };
async function getUnits(sc, force) {
  if (!force && unitsCache[sc]) return unitsCache[sc];
  const seq = ++unitsReqSeq[sc];
  const data = await window.serviceForge.units(sc);
  /* A slower older request must not overwrite fresher cached data. */
  if (seq === unitsReqSeq[sc]) unitsCache[sc] = data;
  return data;
}
async function getTimers(sc, force) {
  if (!force && timersCache[sc]) return timersCache[sc];
  const seq = ++timersReqSeq[sc];
  const data = await window.serviceForge.timers(sc);
  if (seq === timersReqSeq[sc]) timersCache[sc] = data;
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
      if (filters.enabled === 'masked' && !/^masked/.test(u.enabled)) return false;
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
  const seq = ++renderSeq;
  try {
    if (detailState) return await renderDetail(c, seq);
    if (view === 'dashboard') return await renderDashboard(c, force, seq);
    if (view === 'units') return await renderUnits(c, force, seq);
    if (view === 'timers') return await renderTimers(c, force, seq);
    if (view === 'failed') return await renderFailed(c, force, seq);
    if (view === 'audit') return await renderAudit(c, seq);
    if (view === 'guide') return renderGuide(c);
    if (view === 'support') return renderSupport(c);
  } catch (e) {
    if (seq !== renderSeq) return;
    /* No inline onclick: CSP script-src 'self' blocks inline handlers,
       which left this Reload button dead. Wire it with a listener. */
    c.innerHTML = `<div class="card"><h3>Something went wrong</h3>
      <p>${esc(e.message || e)}</p>
      <button class="btn" id="reloadBtn">Reload</button></div>`;
    const rb = $('#reloadBtn');
    if (rb) rb.addEventListener('click', () => location.reload());
  }
}

async function renderDashboard(c, force, seq) {
  c.innerHTML = loading('Reading units from the system…');
  const [sys, usr, timers] = await Promise.all([
    getUnits('system', force), getUnits('user', force), getTimers('system', force)]);
  if (seq !== renderSeq || view !== 'dashboard' || detailState) return;
  const card = (title, data, sc) => `
    <div class="card"><h3>${title}</h3>
      ${data.error ? `<p class="sub">${esc(data.error)}</p>` : `
      <div class="stat-num ${data.summary.failed ? 'bad' : ''}">${data.summary.failed}</div>
      <p class="sub">failed of ${data.summary.total} units ·
        ${data.summary.active} active · ${data.summary.enabled} enabled ·
        ${data.summary.masked} masked</p>
      ${data.warning ? `<p class="sub">${esc(data.warning)}</p>` : ''}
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
        : `<p class="sub">${esc(timers.error || timers.warning ||
            'No upcoming system timers are scheduled.')}</p>`}
        ${nextTimers.length && timers.warning
          ? `<p class="sub">${esc(timers.warning)}</p>` : ''}
        <button class="btn small ghost" data-goto="timers">All timers</button>
      </div>
    </div>
    <h3 class="section-title">Failed units ${failed.length ? `(${failed.length})` : ''}</h3>
    ${failed.length ? unitTable(failed, true)
      : '<div class="card"><p class="sub">No failed units in either scope. The system is reporting a clean state.</p></div>'}`;
  wireCommon(c);
  startCountdown();
}

const ROW_CAP = 600; // DOM cap: a hostile/huge unit list must not freeze the UI
function unitTable(rows, showScope) {
  if (!rows.length) return '<div class="empty">No units match the current filters.</div>';
  const shown = rows.slice(0, ROW_CAP);
  const capNote = rows.length > ROW_CAP
    ? `<p class="result-count">Showing the first ${ROW_CAP} of ${rows.length} units. Refine the search or filters to see the rest.</p>`
    : '';
  return `<div class="table-wrap"><table>
    <thead><tr><th>Unit</th><th>Type</th>${showScope ? '<th>Scope</th>' : ''}
    <th>State</th><th>Sub</th><th>Enabled</th><th>Description</th></tr></thead>
    <tbody id="unitBody">${shown.map(u => `<tr>
      <td><button class="link-btn unit-name" data-detail="${esc(u.unit)}" data-detail-scope="${esc(u.scope)}">${esc(u.unit)}</button></td>
      <td>${esc(u.type)}</td>${showScope ? `<td>${esc(u.scope)}</td>` : ''}
      <td>${statePill(u)}</td><td>${esc(u.sub)}</td><td>${enabledPill(u)}</td>
      <td class="unit-desc">${esc(u.description || '—')}</td></tr>`).join('')}
    </tbody></table></div>${capNote}`;
}

async function renderUnits(c, force, seq) {
  const sc = scope;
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
        ${[['txt', 'Text report'], ['csv', 'CSV'], ['json', 'JSON']]
          .map(([v, l]) => `<option value="${v}" ${exportFmt === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <button class="btn ghost" id="exportBtn">Export</button>
    </div>
    <div id="unitsArea">${loading('Reading units…')}</div>`;
  c.querySelectorAll('[data-scope]').forEach(b => b.addEventListener('click', () => {
    scope = b.dataset.scope;
    renderUnits(c, false, ++renderSeq);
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
  $('#exportFmt').addEventListener('change', e => { exportFmt = e.target.value; });
  $('#exportBtn').addEventListener('click', async () => {
    if (exporting) return;
    exporting = true;
    const btn = $('#exportBtn');
    btn.disabled = true;
    try {
      const r = await window.serviceForge.exportReport(scope, exportFmt);
      toast(r.ok
        ? `Exported ${r.count} units to ${r.path}` +
          (r.warning ? ` Warning: ${r.warning}` : '')
        : 'Export cancelled.');
    } catch (e) { toast(`Export failed: ${e.message || e}`); }
    finally { exporting = false; btn.disabled = false; }
  });
  const data = await getUnits(sc, force);
  /* Scope may have switched while loading: never draw the old scope's
     units under the new scope's label. */
  if (seq !== renderSeq || view !== 'units' || detailState || scope !== sc) return;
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
  if (!area || !data || data.scope !== scope) return;
  if (data.error) {
    delete area.dataset.sig;
    area.innerHTML = `<div class="card"><h3>${esc(scope)} scope unavailable</h3>
      <p class="sub">${esc(data.error)}</p></div>`;
    return;
  }
  const savedFocus = captureUnitFocus(area);
  const rows = filterUnits(data.units);
  const html = `<p class="result-count">${rows.length} of ${data.units.length} ${esc(scope)} units ·
    ${data.summary.failed} failed · ${data.summary.active} active</p>` +
    (data.warning ? `<div class="warn-box"><p>${esc(data.warning)}</p></div>` : '') +
    unitTable(rows, false);
  let sig = html.length;
  for (let i = 0; i < html.length; i++) sig = (Math.imul(sig, 31) + html.charCodeAt(i)) >>> 0;
  if (area.dataset.sig === String(sig)) return; // unchanged: keep DOM and focus
  area.dataset.sig = String(sig);
  area.innerHTML = html;
  wireCommon(area);
  restoreUnitFocus(area, savedFocus);
}
let autoRefreshInFlight = false;
function startAutoRefresh(c) {
  stopAutoRefresh();
  if (!autoRefreshSec) return;
  autoTimer = setInterval(async () => {
    if (view !== 'units' || detailState || modalOpen || document.hidden) return;
    if (autoRefreshInFlight) return; // slow query must not stack overlaps
    autoRefreshInFlight = true;
    const sc = scope;
    try {
      unitsCache[sc] = null;
      const data = await getUnits(sc, true);
      if (view === 'units' && !detailState && scope === sc) drawUnitRows(c, data);
    } catch { /* next tick retries; keep showing last good data */ }
    finally { autoRefreshInFlight = false; }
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

async function renderTimers(c, force, seq) {
  const sc = scope;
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
    renderTimers(c, false, ++renderSeq);
  }));
  const data = await getTimers(sc, force);
  if (seq !== renderSeq || view !== 'timers' || detailState || scope !== sc) return;
  const area = $('#timerArea');
  if (!area) return;
  if (data.error) {
    area.innerHTML = `<div class="card"><p class="sub">${esc(data.error)}</p></div>`;
    return;
  }
  area.innerHTML = (data.warning
    ? `<div class="warn-box"><p>${esc(data.warning)}</p></div>` : '') +
    (data.timers.length ? `<div class="table-wrap"><table>
    <thead><tr><th>Timer</th><th>Next run</th><th>Countdown</th><th>Last run</th>
    <th>Activates</th><th>State</th><th>Enabled</th></tr></thead>
    <tbody id="timerBody">${data.timers.slice(0, ROW_CAP).map(t => `<tr>
      <td><button class="link-btn unit-name" data-detail="${esc(t.unit)}" data-detail-scope="${esc(sc)}">${esc(t.unit)}</button>
        <div class="unit-desc">${esc(t.description || '')}</div></td>
      <td>${esc(t.next || '—')}</td>
      <td class="countdown" ${t.nextMs ? `data-countdown="${t.nextMs}"` : ''}>${esc(countdownText(t.nextMs) || '—')}</td>
      <td>${esc(t.last || '—')}${t.lastMs ? `<div class="unit-desc">${esc(countdownText(t.lastMs))}</div>` : ''}</td>
      <td class="unit-name">${esc(t.activates || '—')}</td>
      <td>${statePill(t)}</td><td>${enabledPill(t)}</td></tr>`).join('')}
    </tbody></table></div>`
    : '<div class="empty" id="timerBody">No timers in this scope.</div>');
  wireCommon(area);
  startCountdown();
}

async function renderFailed(c, force, seq) {
  c.innerHTML = loading('Checking both scopes for failures…');
  const [sys, usr] = await Promise.all([getUnits('system', force), getUnits('user', force)]);
  if (seq !== renderSeq || view !== 'failed' || detailState) return;
  const failed = [...sys.units, ...usr.units].filter(u => u.active === 'failed');
  c.innerHTML = `<div id="failedBody">
    ${failed.length ? `
      <p class="result-count">${failed.length} failed unit${failed.length === 1 ? '' : 's'}.
      Open a unit to read its journal before restarting; a restart suggestion is
      offered on each detail page.</p>${unitTable(failed, true)}`
      : `<div class="card"><h3>No failed units</h3>
         <p class="sub">Both scopes report a clean state right now.</p></div>`}
    ${sys.error ? `<div class="warn-box"><p>System scope: ${esc(sys.error)}</p></div>` : ''}
    ${usr.error ? `<p class="result-count">${esc(usr.error)}</p>` : ''}
    ${sys.warning ? `<div class="warn-box"><p>System scope: ${esc(sys.warning)}</p></div>` : ''}
    ${usr.warning ? `<div class="warn-box"><p>User scope: ${esc(usr.warning)}</p></div>` : ''}
  </div>`;
  wireCommon(c);
}

async function renderAudit(c, seq) {
  c.innerHTML = loading('Reading the local audit log…');
  const { entries } = await window.serviceForge.audit();
  if (seq !== renderSeq || view !== 'audit' || detailState) return;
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
async function renderDetail(c, seq) {
  const { scope: sc, unit } = detailState;
  c.innerHTML = loading(`Reading ${unit}…`);
  const d = await window.serviceForge.detail(sc, unit);
  if (seq !== renderSeq || !detailState || detailState.unit !== unit || detailState.scope !== sc) return;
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
    ${d.warning ? `<div class="warn-box"><p>${esc(d.warning)}</p></div>` : ''}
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
  const stillThisDetail = () => detailState &&
    detailState.unit === unit && detailState.scope === sc;
  let fileSeq = 0;
  $('#showFile').addEventListener('click', async () => {
    const area = $('#fileArea');
    const mySeq = ++fileSeq;
    area.innerHTML = loading('Reading unit file…');
    try {
      const r = await window.serviceForge.unitFile(sc, unit);
      /* A late result must never land in another unit's detail page,
         nor overwrite a newer request for the same page. */
      if (mySeq !== fileSeq || !stillThisDetail() || !area.isConnected) return;
      area.innerHTML = (r.warning
          ? `<div class="warn-box"><p>${esc(r.warning)}</p></div>` : '') +
        (r.text
          ? `<pre class="code" id="fileBox">${esc(r.text)}</pre>`
          : `<div class="warn-box" id="fileBox"><p>${esc(r.error)}</p></div>`);
    } catch (e) {
      if (mySeq === fileSeq && stillThisDetail() && area.isConnected) {
        area.innerHTML = `<div class="warn-box" id="fileBox"><p>${esc(e.message || e)}</p></div>`;
      }
    }
  });
  let journalSeq = 0;
  $('#showJournal').addEventListener('click', async () => {
    const area = $('#journalArea');
    const mySeq = ++journalSeq;
    const lines = Number($('#journalLines').value);
    area.innerHTML = loading('Reading journal…');
    try {
      const r = await window.serviceForge.journal(sc, unit, lines);
      if (mySeq !== journalSeq || !stillThisDetail() || !area.isConnected) return;
      area.innerHTML = (r.warning
          ? `<div class="warn-box"><p>${esc(r.warning)}</p></div>` : '') +
        (r.lines.length
          ? `<pre class="code" id="journalBox">${esc(r.lines.join('\n'))}</pre>`
          : `<div class="card" id="journalBox"><p class="sub">${esc(r.error ||
              'No journal entries for this unit.')}</p></div>`);
    } catch (e) {
      if (mySeq === journalSeq && stillThisDetail() && area.isConnected) {
        area.innerHTML = `<div class="card" id="journalBox"><p class="sub">${esc(e.message || e)}</p></div>`;
      }
    }
  });
  wireCommon(c);
  $('#content').scrollTop = 0;
}

/* ---------- confirmation modal ---------- */
function closeModal() {
  modalOpen = false;
  modalGen++; // a plan still being fetched must not resurrect the modal
  $('#modalRoot').innerHTML = '';
}
async function confirmAction(sc, unit, action) {
  if (modalOpen || modalExecuting) return;
  modalOpen = true; // claim before the plan round-trip, not after
  const gen = modalGen;
  let plan;
  try { plan = await window.serviceForge.plan(sc, unit, action); }
  catch (e) {
    if (gen === modalGen) { modalOpen = false; toast(e.message || String(e)); }
    return;
  }
  if (gen !== modalGen || !modalOpen) return; // dismissed while fetching
  const root = $('#modalRoot');
  if (plan.blocked) {
    root.innerHTML = `<div class="modal-back"><div class="modal" role="alertdialog" aria-modal="true" aria-label="Action blocked">
      <h2>Action blocked</h2>
      <div class="warn-box"><p>${esc(plan.blocked)}</p></div>
      <div class="actions"><button class="btn" id="mCancel">Close</button></div>
    </div></div>`;
    $('#mCancel').addEventListener('click', closeModal);
    $('#mCancel').focus();
    return;
  }
  const isMask = action === 'mask';
  root.innerHTML = `<div class="modal-back"><div class="modal" role="alertdialog" aria-modal="true" aria-label="Confirm action">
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
  $('#mCancel').addEventListener('click', () => {
    if (!modalExecuting) closeModal();
  });
  $('#mOk').addEventListener('click', async () => {
    if (modalExecuting) return;
    modalExecuting = true;
    const btn = $('#mOk');
    btn.disabled = true;
    btn.textContent = 'Working…';
    const cancel = $('#mCancel');
    if (cancel) cancel.disabled = true;
    try {
      const r = await window.serviceForge.execute(plan.planId);
      modalExecuting = false;
      closeModal();
      unitsCache[sc] = null; timersCache[sc] = null;
      toast(`${action} ${unit}: done` +
        (r && r.warning ? `, but ${r.warning}.` : '.') +
        (r && r.auditRecorded === false
          ? ' The audit log could not be written.' : ''));
      render(true);
    } catch (e) {
      modalExecuting = false;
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
/* Honest mode banner: fixture mode and a missing pkexec must never be
   silent — actions would otherwise look real while going to a fixture,
   or fail only after the user confirms a system plan. */
(async () => {
  try {
    const meta = await window.serviceForge.meta();
    const banner = $('#metaBanner');
    if (!banner || !meta) return;
    if (meta.fixture) {
      banner.textContent = 'Test fixture mode is active: units and actions ' +
        'come from seeded fixture data, not the real system.';
      banner.hidden = false;
    } else if (!meta.pkexec) {
      banner.textContent = 'Administrator approval tool (pkexec) is not ' +
        'installed, so system-scope changes cannot be made from ' +
        'ServiceForge. Install policykit-1 or use a terminal. ' +
        'Viewing and user-scope actions still work.';
      banner.hidden = false;
    }
  } catch { /* meta is advisory; the views report their own errors */ }
})();

/* ---------- Back law (2026-12-17) ----------
   Internal Back/navigation is immediate (this app has no unsaved edits);
   the renderer reports running state to the main process, which asks
   Stay / Exit before the window closes. */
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

backLawWatch(window.serviceForge, () => ({
  running: modalExecuting || exporting,
  detail: modalExecuting ? 'A service action is running.' : '',
}));
