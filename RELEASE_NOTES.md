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
