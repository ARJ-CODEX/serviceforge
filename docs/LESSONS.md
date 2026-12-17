# Lessons — ServiceForge

By A.R.J. Mistakes found during build and simulation, with solutions to
reuse in later apps.

## 1. Dependency chips exposed slice/scope units with full actions

- **Mistake:** the first detail page rendered dependency chips for every
  dependency, including `system.slice`. Opening it offered stop/mask, even
  though slices and scopes are outside the explorer's five unit types and
  stopping them is dangerous.
- **Solution:** `actionBlocked` now allowlists actions per type: service,
  socket, and timer get all actions; mounts get start/stop/restart only;
  targets get start/restart only; every other type is dependency-context
  only with an explanation. Rule: any unit reachable in the UI must have a
  deliberate action policy, not a default.

## 2. Inline styles violated the strict CSP

- **Mistake:** the detail header used two `style="..."` attributes. With
  `style-src 'self'` the browser refused them (visible only in the renderer
  console during fixture simulation), silently dropping layout.
- **Solution:** moved both to stylesheet classes and added a static test
  forbidding `style=` in the renderer. Rule: grep for inline styles and
  inline handlers before simulation; capture renderer console messages in
  the smoke harness so CSP refusals are loud.

## 3. Smoke harness assumed a search always returns rows

- **Mistake:** the simulation read `#unitBody` text after searching a term
  with zero results in fixture system scope; the empty state has no
  `#unitBody`, so the harness crashed instead of reporting.
- **Solution:** search a term that exists in each mode and use optional
  chaining for probe reads. Rule: simulation probes must tolerate the
  app's legitimate empty states.

## 4. User scope and pkexec are absent in this VM

- **Fact:** the build VM runs as root with no user bus
  (`systemctl --user` cannot connect) and no `/usr/bin/pkexec`.
- **Handling:** real-system simulation covered system-scope browsing,
  detail, unit file, journal, timers, and failed view against live
  `systemctl`. Action lifecycle (user dummy service
  start/stop/enable/disable/mask/unmask, system restart through a recording
  fake `pkexec`, essential-unit block, export, audit) ran against a seeded
  fixture whose shim binaries live in a marked temp directory; in fixture
  mode every command resolves inside that directory so real units cannot be
  touched. The real `pkexec` prompt and a real user-bus session still need
  verification on a desktop login. The app reports both absences honestly
  instead of failing silently.

## 5. Rust parsing is faster only at unrealistic scale

- **Measurement:** Rust parsed 200k unit lines about 3.4x faster than JS,
  but at a realistic 500 units the spawn overhead made it equal or slower
  end-to-end, and `systemctl` itself dominates (~43 ms vs 0–3 ms parse).
- **Solution:** did not ship the binary; kept the reproducible benchmark
  and the numbers in `docs/RUST_ASSESSMENT.md`. Rule: measure end-to-end
  at realistic scale, including process spawn, before bundling native code.

## Simulation results

Real system (Xvfb, live `systemctl`): dashboard loaded; 353 merged system
units; search `dbus` returned 10 rows; detail, unit file, and journal
loaded; detail closed via Back; 14 timers; failed view reported none plus
the honest user-scope message; audit view loaded; guide/support/rapid
switching fine; no horizontal overflow at 1240px or 880px.

Fixture (seeded fake units): 8 system / 4 user units; dummy user service
start, stop, enable, disable, mask (with acknowledgement), unmask all
completed through the real plan-confirmation UI; system restart went
through the recording fake `pkexec` with exact argv
`pkexec systemctl restart seeded.service`; stopping `dbus.service` was
blocked with explanation and no confirm button; export wrote 8 units;
audit log recorded all 7 actions; 2 failed units shown; no overflow.

## 6. electron-builder .deb step failed under shared-VM pressure

- **Mistake:** the combined AppImage+deb build produced the AppImage, then
  the fpm-based .deb step failed (the VM `/tmp` is a 512 MiB tmpfs shared
  with parallel builds) and a retry with a local `TMPDIR` timed out under
  CPU contention.
- **Solution:** built the .deb with `dpkg-deb` from electron-builder's own
  `linux-unpacked` output, with the same layout (`/opt/ServiceForge`,
  desktop entry, hicolor icon, `/usr/bin` symlink), control metadata, and
  dependencies declared in `package.json`. Verified with `dpkg-deb --info`.
  Rule: when fpm is the bottleneck, `dpkg-deb` over the unpacked tree is a
  faithful fallback; record which path produced the artifact.

## Back law (2026-12-17)

- **Lesson:** ServiceForge closed its window with no Stay/Exit question, so a stray
  close could discard unsaved work or stop a running operation silently, and
  child-process cleanup on quit was fire-and-forget.
- **Fix:** the main process intercepts window `close` (`back-law.js`),
  asks Stay / Exit (stronger wording when the renderer reports unsaved
  changes or running work, or the main process knows work is running), and
  after a confirmed Exit runs cleanup and awaits it (SIGTERM, bounded wait,
  then SIGKILL for survivors) so no zombie/orphaned processes remain.
  Internal Back/navigation is immediate unless unsaved data or a running
  operation would be lost. Smoke/simulation runs bypass the prompt.
- **Reuse:** keep the renderer dirty/running report honest whenever a new
  editor or long operation is added, and cover the guard with
  `tests/back-law.test.mjs`.

## Similar-bugs audit (2026-12-17, GameBoostForge patterns)

- **Spawn hang / orphaned grandchildren (present, fixed):** `run()` settled
  only on `close` and killed only the direct child on timeout, so a
  grandchild inheriting the pipes could hang the promise forever and
  survive quit. Fix: shared `proc.js` spawns detached (own process group),
  kills the whole group on timeout/quit, and settles on `exit` after a
  short pipe-drain grace even if `close` never fires. Regression test with
  a real pipe-holding grandchild in `tests/similar-bugs.test.mjs`.
- **Audit journal overwrite (present, fixed):** the audit log was rewritten
  whole-file non-atomically; a crash mid-write truncated it and the next
  session reset it to empty. Fix: serialized writes, unique temp file,
  fsync, atomic rename.
- **Path guard (present, fixed):** the fixture-directory check was a lexical
  prefix test, bypassable by `..` and symlinks into `/proc`, `/sys`, `/dev`.
  Fix: `path.resolve` + `realpath` + containment re-check; export test path
  must stay inside the canonical fixture directory.
- **Absent / not applicable:** CSP inline styles (renderer already uses
  classes; back-law dialog uses CSSOM, which `style-src 'self'` allows —
  verified by computed style in Electron), auto-restore timer (none),
  read-back sampling (single-unit actions, nothing sampled).

## Visual overflow audit (2026-12-17)
- **Result:** audit passed as-is (51 checks: every view incl. unit detail
  and action modal, hostile long unit names/descriptions/paths, huge
  counts, far-future countdowns, 800x600/1024x768/1280x800 + 22px root).
- **Hardening:** the DiskForge subtitle bug pattern was latent here (card
  subtitles/detail/warning text had no overflow-wrap), so the same
  wrap-anywhere + min-width:0 + tabular-numbers rules were applied
  preventively. Regression harness: `tools/ui-overflow.js` +
  `tools/ui-overflow-stub.js`.

## Permanent-test audit (2026-12-17, group C)

- **No main-process job claim:** two action plans could run systemctl
  concurrently. Fix: synchronous claim before plan consumption.
- **Focus destroyed by auto-refresh:** unit table rebuilt via innerHTML
  on every auto-refresh tick. Fix: capture/restore focused unit button;
  signature guard skips rebuild when HTML is unchanged.
