# Changelog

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
