# ServiceForge User Guide

Version 1.0.4. Download: https://github.com/ARJ-CODEX/serviceforge/releases

By A.R.J. ServiceForge explores and safely manages systemd units on
Ubuntu/Linux. Viewing never changes anything; every change shows an exact
plan preview first.

## Dashboard

Counts for system and user scopes, failed units that need attention, and the
next timers to fire. If the user service manager is not reachable (for
example in a container or recovery session), the user card says so plainly
and system scope still works.

## Units explorer

Browse services, sockets, timers, mounts, and targets. Switch between
**System** and **User** scope, filter by type, active state, and enabled
state, search by name or description, and sort. Units that exist as files
but are not loaded appear as inactive with their enabled state, so disabled
and masked units are visible before they ever run.

Auto-refresh (10/30/60 seconds) is optional, pauses while a confirmation is
open, and stops when you leave the view. Nothing runs in the background.

Export writes the current scope as a text report, CSV, or JSON file. Exports
are read-only snapshots.

## Unit detail

Select a unit name for description, load/active/sub state, main process,
memory and CPU time where the system exposes them, start time, result,
restart count, unit file path, and dependencies: Requires, Wants, After,
Before, Conflicts, triggered-by/triggers, all dependencies, and reverse
dependencies (units that need this one). Dependency chips open that unit.
**Back** (or Escape) returns to the list.

**Show unit file** displays the unit file read-only, with terminal escape
sequences stripped. **Show journal** displays the most recent 40, 80, or 200
journal lines for the unit. Journal access can be limited by system
permissions; if entries are unavailable the app says so instead of guessing.

## Actions

Start, stop, restart, enable, disable, mask, and unmask each open a
confirmation showing the exact command that will run:

- User units: `systemctl --user <action> -- <unit>`
- System units: `pkexec /usr/bin/systemctl <action> -- <unit>` — the system
  administrator prompt asks for approval; ServiceForge never sees your
  password. Cancelling the prompt changes nothing.

Remember: enable/disable only change start-at-boot links; a running unit
keeps running until stopped. Masking is stronger than disabling: a masked
unit cannot be started manually or by dependencies until unmasked, so it
needs an extra acknowledgement checkbox.

Essential units — the message bus, journal, login manager, display manager,
network manager, core targets, session scopes, and similar — cannot be
stopped, restarted, disabled, or masked in ServiceForge, because doing so
can end your session or break core functions. The blocked dialog explains
why. Power and state-change units (poweroff, reboot, shutdown, umount, sleep,
rescue, emergency, suspend, hibernate, and similar targets and services)
cannot be started or restarted here either, and essential core targets
(multi-user, graphical, basic, sysinit, local-fs, sockets, default)
cannot be started or restarted here. Other targets only offer
start/restart; mounts do not offer
enable/disable/mask; slice/scope units are shown for dependency context only.

## Timers

Every timer with next and last run, a live countdown, the unit it activates,
and its state. Timers with no scheduled next run show a dash.

## Failed units

All failed units in both scopes. Open one and read its journal before
restarting; the detail page suggests restart only after the cause is fixed.

## Audit log

Every confirmed action attempted from ServiceForge is recorded locally
with time,
scope, unit, action, and result (most recent 500). It never leaves this
computer.

## Troubleshooting

- **"User service manager is not reachable"** — you are not in a normal
  desktop login session (container, recovery, or remote shell without a user
  bus). Log in on the desktop and reopen.
- **"pkexec is not installed"** — install `policykit-1`, or use a terminal
  for system changes. The `.deb` declares this dependency.
- **Journal empty** — the unit may not have logged, or your account may lack
  journal read permission (the `systemd-journal` group on Ubuntu).
- **Action failed** — the exact system error is shown and recorded in the
  audit log. Check the unit journal for the underlying cause.

## Support and Pro

ServiceForge is free to use with no locked features. A Pro path is prepared
in the architecture, but no Pro checkout or license activation is active in
this release. You can support A.R.J voluntarily through the coffee icon in
the app, which opens the official donate page: https://arj-donate.pages.dev.
No feature is locked behind a donation.
Verified bug reporters may opt in to contributor credit; A.R.J remains owner.

## Closing the app and unsaved changes

Closing the ServiceForge window always asks Stay or Exit first, so the app never closes by accident from its main screen. The question is stronger when there are unsaved changes or work is running, and choosing Stay leaves everything untouched. Moving between views and Back from a unit detail are immediate. If a service action is running, the exit question warns before the action command is stopped. After you confirm Exit, ServiceForge stops its own helper processes and waits for cleanup, so no zombie or orphaned processes are left behind. Your saved data and settings are preserved.
