# ServiceForge

FORGE brand. Owner and author: A.R.J. Official GitHub: https://github.com/ARJ-CODEX — repository: https://github.com/ARJ-CODEX/serviceforge

ServiceForge by A.R.J is a native Ubuntu/Linux desktop app for exploring and
safely managing systemd units. It is part of the FORGE brand line.

Official GitHub: https://github.com/ARJ-CODEX

## Features

- **Units explorer** — services, sockets, timers, mounts, and targets in
  system and user scope, including units that exist as files but are not
  loaded. Filter by type, active state (active/failed/inactive), and enabled
  state (enabled/disabled/static/masked); search by name or description;
  sort by failed-first, name, state, or type. Optional bounded auto-refresh
  (10/30/60 s) that pauses during confirmations and stops off-view.
- **Unit detail** — description, load/active/sub state, main PID, memory and
  CPU time where exposed, active-since timestamp, fragment path, result and
  restart count, Requires/Wants/After/Before/Conflicts, triggered-by/triggers,
  full dependency and reverse-dependency lists with clickable navigation,
  a read-only sanitized unit-file viewer, and recent journal lines
  (40/80/200, bounded).
- **Timers** — next/last run, live countdown, activated unit, state.
- **Failed dashboard** — failed units from both scopes with journal-first
  restart guidance.
- **Safe actions** — start, stop, restart, enable, disable, mask, unmask.
  Every action shows an exact plan preview (the precise fixed-argument
  command) before anything runs. User units run directly; system units run
  only through the system administrator prompt (`pkexec`) — ServiceForge
  never asks for or sees your password. Essential units (message bus,
  journal, login manager, display manager, network manager, core targets,
  session scopes, and similar) cannot be stopped, restarted, disabled, or
  masked here. Masking requires an extra acknowledgement.
- **Audit log** — every attempted action is recorded locally (most recent
  500 entries) with time, scope, unit, action, and result.
- **Export** — unit list/report as text, CSV, or JSON.

## Safety design

- Strict unit-name allowlist validation; shell metacharacters, whitespace,
  slashes, and path traversal are rejected before any command runs.
- Commands run with fixed arguments, never through a shell, with timeouts,
  output caps, and child cleanup on quit (no orphaned processes).
- Sandboxed renderer, context isolation, narrow validated IPC, and a strict
  Content Security Policy with `connect-src 'none'`. Fully offline.
- Single-use action plan tokens expire after five minutes.
- Unit files and journal output are sanitized (terminal escapes stripped)
  and shown read-only.

## Install

Download the AppImage or `.deb` from the official release, verify it against
`SHA256SUMS`, then run the AppImage or install the `.deb` with your package
manager. Builds are unsigned; this is stated honestly in the release notes.
System-scope actions need `policykit-1` (`pkexec`), declared as a `.deb`
dependency.

## Guide

See [GUIDE.md](GUIDE.md) or the in-app Guide view.

## License

Proprietary A.R.J license. See [LICENSE](LICENSE). Owner: A.R.J.
