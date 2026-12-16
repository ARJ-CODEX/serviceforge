# Rust Assessment — ServiceForge

Date: 2026-12-16. Owner: A.R.J.

## Candidate

Parsing `systemctl list-units` / `show` output — the only repeated
text-processing workload in ServiceForge. Everything else is bounded UI
work or waiting on `systemctl` itself.

## Measurement

`tools/bench.mjs` against `rust/` (release build, opt-level 3), median of
5 runs, two bench sessions. Identical count/failed results from both
implementations at both scales.

Realistic scale — 500 unit lines (a large desktop has roughly 300–600
units across all types; this VM reports 353 merged units). End-to-end,
including process spawn and stdin transfer for Rust:

| Implementation | Session 1 median | Session 2 median |
| --- | ---: | ---: |
| JS `core.parseListUnits` (in-process) | 2.48 ms | 3.36 ms |
| Rust binary (spawn + stdin + parse) | 3.49 ms | 6.52 ms |

Parsing this VM's real 230-line `list-units` output in JS takes 0–3 ms,
while `systemctl list-units` itself takes about 43 ms. Parsing is not the
bottleneck at any realistic scale, and the Rust spawn overhead cancels its
parse advantage.

Unrealistic scale — 200,000 unit lines (15.8 MiB; no real machine has
200,000 units):

| Implementation | Session 1 median | Session 2 median |
| --- | ---: | ---: |
| JS `core.parseListUnits` | 351.88 ms | 407.94 ms |
| Rust binary | 102.78 ms | 115.35 ms |

Rust is about 3.4x faster there, as expected for a tight parse loop.

## Decision

Do not ship the Rust binary. The standing rule is to ship Rust only where
it measurably improves the real workload; at real unit counts it is equal
or slower end-to-end, and bundling a native binary would add size, a
second validation surface, and fallback complexity for no user-visible
gain. The JavaScript parser in `core.js` is the shipped implementation
(it also performs the strict unit-name validation the benchmark's Rust
parser deliberately omits, which accounts for part of the JS cost).

The benchmark source stays in `rust/` and `tools/bench.mjs` so the
measurement is reproducible. If a future feature adds a genuinely
CPU-bound workload (for example full-journal analysis), reassess with the
same measure-first rule.
