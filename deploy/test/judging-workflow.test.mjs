// Guards .github/workflows/judging-health.yml: scheduled, read-only, every action pinned by full commit SHA, no secret, no deploy.
// Run: node --test deploy/test/*.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { join } from 'node:path';
import { ROOT } from './static-server.mjs';

const text = readFileSync(join(ROOT, '.github', 'workflows', 'judging-health.yml'), 'utf8');
const code = text.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');

describe('judging-health.yml', () => {
  it('runs on a schedule and by hand, with read-only permissions', () => {
    assert.match(code, /^on:\n {2}schedule:\n {4}- cron: "[^"]+"\n {2}workflow_dispatch:/m);
    assert.match(code, /^permissions:\n {2}contents: read\n/m);
    assert.doesNotMatch(code, /(?:write|admin)\b/);
  });
  it('pins every action by a 40-character commit SHA', () => {
    const uses = [...code.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
    assert.ok(uses.length >= 2);
    for (const u of uses) assert.match(u, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, u);
  });
  it('uses no secret and does not deploy, push or post', () => {
    assert.doesNotMatch(code, /secrets\.|wrangler|--deploy|git push|curl -X POST|\bPOST\b/);
    assert.match(code, /run: node deploy\/judging-health\.mjs/);
  });
});
