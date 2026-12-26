import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('permanent audit: execute claim in main before plan consumption', () => {
  const main = read('main.js');
  assert.ok(main.indexOf('if (executeBusy)') < main.indexOf('plans.delete(planId)'));
});
test('permanent audit: auto-refresh rerender preserves unit focus, signature-guarded', () => {
  const app = read('app.js');
  assert.match(app, /captureUnitFocus\(area\)/);
  assert.match(app, /restoreUnitFocus\(area, savedFocus\)/);
  assert.match(app, /area\.dataset\.sig === String\(sig\)/);
});
