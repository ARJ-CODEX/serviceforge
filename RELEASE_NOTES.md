# ServiceForge 1.0.5

Credit-text update. Native Linux desktop application: AppImage and
.deb (x64), unsigned; verify downloads against SHA256SUMS.

- Removed the "By A.R.J" credit text from the interface. The three
  circular A.R.J link icons (GitHub, A.R.J apps home, and the coffee
  donate icon) and © A.R.J remain in the menu footer, with no bottom
  footer bar. Existing settings and user data are preserved.
- You can support A.R.J voluntarily through the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. No feature is locked behind a donation.

## Assets

- `ServiceForge-1.0.5-linux-x86_64.AppImage`
- `ServiceForge-1.0.5-linux-amd64.deb`
- `RELEASE_NOTES.md`
- `SHA256SUMS` — verify downloads against these checksums.

---

# ServiceForge 1.0.4

Icon-update release by A.R.J. Native Linux desktop application: AppImage and
.deb (x64), unsigned; verify downloads against SHA256SUMS.

- Updated the A.R.J link icons in the menu (GitHub, apps home, and donate),
  with the apps-home icon showing the complete A/J mark inside its circle.
- The free version is complete and no feature is locked. No Pro checkout or
  license activation is active in this release. You can support A.R.J
  voluntarily through the coffee icon in the app, which opens the official
  donate page: https://arj-donate.pages.dev. No feature is locked behind a
  donation.
- Existing settings and user data are preserved.

## Assets

- `ServiceForge-1.0.4-linux-x86_64.AppImage`
- `ServiceForge-1.0.4-linux-amd64.deb`
- `RELEASE_NOTES.md`
- `SHA256SUMS`

---

# ServiceForge 1.0.3

Hardening release by A.R.J. Native Linux desktop application: AppImage and
.deb (x64), unsigned; verify downloads against SHA256SUMS.

- Power and state-change units cannot be started or restarted here — now including soft-reboot.target, systemd-soft-reboot.service, and the runlevel0-6 alias targets, alongside poweroff, reboot, halt, rescue, emergency, and suspend/hibernate units.
- Essential core targets (multi-user, graphical, basic, sysinit, and similar) cannot be started or restarted from the explorer.
- Every systemctl command places -- before the unit name, action results are read back and verified, and partial data is surfaced instead of looking complete.
- Child-process environment is allowlisted so external variables cannot redirect systemctl to a fake bus.
- Existing settings and user data are preserved.

## Assets

- `ServiceForge-1.0.3-linux-x86_64.AppImage`
- `ServiceForge-1.0.3-linux-amd64.deb`
- `RELEASE_NOTES.md`
- `SHA256SUMS`
