// Rust vs JS parsing benchmark. Owner: A.R.J.
// Usage: node tools/bench.mjs <rust-binary>
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const rustBin = process.argv[2];

function gen(n) {
  const lines = [];
  for (let i = 0; i < n; i++) {
    lines.push(`svc-${i}.service loaded ${i % 97 === 0 ? 'failed' : 'active'} running Service number ${i} with a description`);
  }
  return lines.join('\n');
}
function jsParse(text) {
  const rows = core.parseListUnits(text);
  let checksum = 0;
  for (const r of rows) {
    for (let i = 0; i < r.unit.length; i++) {
      checksum = (Math.imul(checksum, 31) + r.unit.charCodeAt(i)) >>> 0;
    }
  }
  return `${rows.length} ${rows.filter(r => r.active === 'failed').length} ${checksum}`;
}
function timeit(label, fn, runs = 5) {
  const times = [];
  let out = '';
  for (let i = 0; i < runs; i++) {
    const t0 = process.hrtime.bigint();
    out = fn();
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  console.log(`${label}: median ${times[Math.floor(times.length / 2)].toFixed(2)} ms ` +
    `(runs ${times.map(t => t.toFixed(2)).join(', ')}) -> ${out}`);
  return out;
}
for (const n of [500, 200000]) {
  const text = gen(n);
  console.log(`\n== ${n} unit lines (${(text.length / 1024).toFixed(0)} KiB) ==`);
  const jsOut = timeit('JS core.parseListUnits (in-process)', () => jsParse(text));
  if (rustBin) {
    const rustOut = timeit('Rust binary (spawn + stdin + parse)', () =>
      execFileSync(rustBin, [], { input: text, maxBuffer: 64 * 1024 * 1024 })
        .toString().trim());
    // JS checksum is 32-bit, Rust is 64-bit; compare count+failed exactly.
    const [jc, jf] = jsOut.split(' '); const [rc, rf] = rustOut.split(' ');
    console.log(`identical count/failed: ${jc === rc && jf === rf} (${jc}/${jf} vs ${rc}/${rf})`);
  }
}
