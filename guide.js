'use strict';
window.SF_GUIDE = [
  ['Dashboard', 'Counts for system and user scopes, failed units that need attention, and the next timers to fire. Viewing never changes anything.'],
  ['Units explorer', 'Browse services, sockets, timers, mounts, and targets in system or user scope. Filter by type, active state, and enabled state; search by name or description; sort by name, state, or type. Units that exist as files but are not loaded are shown as inactive.'],
  ['Unit detail', 'Select a unit name to see description, load/active/sub state, main process, memory and CPU time where the system exposes them, start time, unit file path, dependencies (Requires, Wants, After, Before), reverse dependencies, the read-only unit file, and recent journal lines for that unit. Dependency chips open that unit. Use Back to return to the list.'],
  ['Actions and safety', 'Start, stop, restart, enable, disable, mask, and unmask always show an exact plan preview first: the precise command, scope, and warnings. User units run directly. System units run only through the system administrator prompt (pkexec); ServiceForge never asks for your password itself. Essential units such as the message bus, journal, login manager, and display manager cannot be stopped, disabled, masked, or restarted here. Masking needs an extra acknowledgement because a masked unit cannot start at all until unmasked.'],
  ['Timers', 'Every timer with its next and last run, a live countdown, the unit it activates, and its enabled state. Select a timer for full detail.'],
  ['Failed units', 'All failed units in both scopes with a restart suggestion. Restart still shows the plan preview and, for system units, the administrator prompt. Check the journal in the unit detail before restarting repeatedly.'],
  ['Audit log', 'Every action attempted from ServiceForge is recorded locally with time, scope, unit, action, and result. The log stays on this computer and keeps the most recent 500 entries.'],
  ['Export', 'Export the current scope as a text report, CSV, or JSON file. Exports are read-only snapshots; they never change units.'],
  ['Auto-refresh', 'In the Units view you can refresh automatically every 10, 30, or 60 seconds. It pauses while a confirmation is open and stops when you leave the view, so nothing runs in the background.'],
  ['Offline and private', 'ServiceForge works fully offline, opens no network connections, and sends no data anywhere. Unit names are strictly validated and commands run with fixed arguments, never through a shell.'],
  ['Support and Pro', 'ServiceForge is free to use. A Pro and sponsor path is prepared in the Support view; no checkout or wallet is active until A.R.J publishes official details.'],
  ['Contributor credit', 'A verified bug reporter may opt in to be credited by chosen display name and GitHub profile as a development contributor. A.R.J remains the owner. Official GitHub: https://github.com/ARJ-CODEX'],
];
