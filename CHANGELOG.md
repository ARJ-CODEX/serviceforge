# Changelog

## 1.0.5

- Removed the "By A.R.J" credit text from the interface. The three circular A.R.J link icons (GitHub, A.R.J apps home, and the coffee donate icon) and © A.R.J remain in the menu footer, with no bottom footer bar.
- Existing settings and user data are preserved. You can support A.R.J voluntarily through the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. No feature is locked behind a donation.
- Unsigned Linux x86_64 AppImage and .deb; verify the SHA-256 checksums.

## 1.0.4 — 2026-12-26

- Updated the A.R.J link icons in the menu (GitHub, apps home, and donate), with the apps-home icon showing the complete A/J mark inside its circle.
- Existing settings and user data are preserved.

## 1.0.3 — 2026-12-26

- Power and state-change units cannot be started or restarted here — now including soft-reboot.target, systemd-soft-reboot.service, and the runlevel0-6 alias targets, alongside poweroff, reboot, halt, rescue, emergency, and suspend/hibernate units.
- Essential core targets (multi-user, graphical, basic, sysinit, and similar) cannot be started or restarted from the explorer.
- Every systemctl command places -- before the unit name, action results are read back and verified, and partial data is surfaced instead of looking complete.
- Child-process environment is allowlisted so external variables cannot redirect systemctl to a fake bus.

## 1.0.2 — 2026-12-18

- Scrollability fix (2026-12-18 scroll audit): the navigation drawer now scrolls vertically, so every menu item stays reachable in short windows and at larger font sizes.
- Unsigned Linux x86_64 AppImage and .deb; verify the SHA-256 checksums.

## 1.0.1

- Back law: closing the ServiceForge window now asks Stay / Exit first, with
  stronger wording when unsaved changes or a running operation would be
  lost. Internal Back/navigation stays immediate unless unsaved data or a
  running operation is at stake, then it asks with clear options.
- Confirmed exit runs cleanup and waits for helper processes to end, so
  no zombie or orphaned processes remain. Saved data/config preserved.
- Similar-bugs audit fixes (process-group kill, CSP-safe styles,
  canonical path guards, full read-back verification where applicable).
- Unsigned Linux x86_64 AppImage and .deb; verify the SHA-256 checksums.

- Permanent-test audit: unit actions take a main-process claim before plan consumption, and auto-refresh preserves keyboard focus.

## 1.0.0

- First release. systemd units explorer (services, sockets, timers, mounts,
  targets; system and user scope), filters/search/sort, unit detail with
  dependencies and reverse dependencies, read-only unit file and journal
  viewers, timers with countdowns, failed-unit dashboard, confirmed safe
  actions with exact plan preview and essential-unit protection, local audit
  log, and text/CSV/JSON export. AppImage and .deb for Ubuntu/Linux.
  Unsigned builds, stated honestly.
