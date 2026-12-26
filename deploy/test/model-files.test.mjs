// T-728 (constraints.md SB-09): the model and WASM files the pages load stay inside their size budget.
// The sizes come from tools/models.lock.json, which tools/fetch-models.mjs checks byte for byte against what it downloads, so this
// test needs no network and no model file on disk. Run: node --test deploy/test/*.test.mjs
// The two limits are test settings, not runtime values (the coverage floor in packages/proxy/vitest.config.ts is the same kind):
//   TOTAL_LIMIT_BYTES  constraints.md SB-09: "Model files total, about 300 MB, limit 500 MB" (decimal megabytes)
//   PAGES_FILE_LIMIT   Cloudflare Pages serves a single file up to 25 MiB (CLAUDE.md section 3, Tech stack row "Hosting")
// VERIFY IN CLOUDFLARE: the 25 MiB single-file limit is still the Pages limit on the day of the deploy.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const TOTAL_LIMIT_BYTES = 500 * 1_000_000;
const PAGES_FILE_LIMIT = 25 * 1024 * 1024;

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const lock = JSON.parse(readFileSync(join(root, 'tools', 'models.lock.json'), 'utf8'));
const files = Object.values(lock.features).flatMap((f) => f.files);

/** Pure rule, so the negative cases below do not depend on the real lock. */
export function overBudget(list, totalLimit = TOTAL_LIMIT_BYTES, fileLimit = PAGES_FILE_LIMIT) {
  const total = list.reduce((sum, f) => sum + f.bytes, 0);
  return { total, tooBig: list.filter((f) => f.bytes > fileLimit).map((f) => f.path), overTotal: total > totalLimit };
}

describe('model files (tools/models.lock.json)', () => {
  it('the lock lists files and each has a positive whole size', () => {
    assert.ok(files.length > 0);
    for (const f of files) assert.ok(Number.isInteger(f.bytes) && f.bytes > 0, f.path);
  });

  it('the total is inside the SB-09 limit, and no single file is over what Pages serves', () => {
    const r = overBudget(files);
    assert.equal(r.overTotal, false, `total ${r.total} bytes`);
    assert.deepEqual(r.tooBig, []);
  });

  it('negative: a list over either limit is caught', () => {
    assert.equal(overBudget([{ path: 'a', bytes: TOTAL_LIMIT_BYTES + 1 }]).overTotal, true);
    assert.deepEqual(overBudget([{ path: 'big.onnx', bytes: PAGES_FILE_LIMIT + 1 }]).tooBig, ['big.onnx']);
    assert.deepEqual(overBudget([{ path: 'ok.onnx', bytes: PAGES_FILE_LIMIT }]).tooBig, []);
  });
});
