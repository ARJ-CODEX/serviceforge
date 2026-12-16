# ServiceForge 1.0.0 — Release Notes

By A.R.J. FORGE brand. Ubuntu/Linux, x86_64.

ServiceForge is a native desktop explorer for systemd units: services,
sockets, timers, mounts, and targets in system and user scope, with
filters, search, and sorting; unit detail with dependencies, reverse
dependencies, read-only unit file, and recent journal; timers with live
countdowns; a failed-unit dashboard; confirmed safe actions
(start/stop/restart/enable/disable/mask/unmask) with exact plan preview,
administrator approval through the system prompt for system units, and
essential-unit protection; a local audit log; and text/CSV/JSON export.

## Artifacts

- `ServiceForge-1.0.0-linux-x86_64.AppImage`
- `ServiceForge-1.0.0-linux-amd64.deb` (depends on systemd and policykit-1
  for system-scope actions, plus standard Electron runtime libraries)
- `SHA256SUMS` — verify downloads against these hashes.

## Signing status

These builds are **unsigned**. No code-signing certificate was applied.
Verify the SHA-256 hashes before installing, and only download from the
official source: https://github.com/ARJ-CODEX

## Verification performed

- 17 unit/static/hostile-input tests, run three times, all passing.
- Real-system GUI simulation under Xvfb against live `systemctl`
  (353 merged system units, detail/unit-file/journal/timers/failed views,
  no horizontal overflow at desktop or narrow width).
- Seeded-fixture action simulation: dummy user service
  start/stop/enable/disable/mask/unmask through the confirmation UI,
  system restart through a recording fake administrator prompt with exact
  argv, essential-unit block, export, and audit log. Real essential
  services were never touched.
- Packaged smoke: both the unpacked build and the AppImage launch and load
  the dashboard.
- Icon verified under circle/squircle/rounded/square masks and at
  96/64/48/32 px; transparent outside the frame, no white.

## Known limits

- The build VM had no user service bus and no `pkexec`, so the real
  administrator prompt and a real desktop user session still need
  verification on a normal Ubuntu login. The app reports both absences
  honestly when they occur.
- Journal visibility follows system permissions.
- Rust was assessed and measured for output parsing and deliberately not
  shipped: at realistic unit counts it was not faster end-to-end. See
  `docs/RUST_ASSESSMENT.md`.

## License

Proprietary A.R.J license. Owner: A.R.J.
