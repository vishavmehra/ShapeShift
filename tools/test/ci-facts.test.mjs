// tools/lib/site-facts.mjs ciFacts: the jobs of ci.yml as the evidence pages list them (sites/*/data/conformance.json, "ci.jobs").
// A job named from its matrix (`e2e (${{ matrix.project }})`, one leg per engine since 2026-12-26) must read as the engines, never as the template.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ciFacts } from '../lib/site-facts.mjs';

const scratch = [];
afterEach(() => scratch.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const rootWith = (yml) => {
  const root = mkdtempSync(join(tmpdir(), 'ss-ci-facts-'));
  scratch.push(root);
  mkdirSync(join(root, '.github/workflows'), { recursive: true });
  writeFileSync(join(root, '.github/workflows/ci.yml'), yml);
  return root;
};

describe('ciFacts', () => {
  it('reads the id and the name of each job, and the id when a job has no name', () => {
    const root = rootWith('name: ci\non:\n  push:\n    branches: [main]\njobs:\n  check:\n    name: check (Node 22)\n    runs-on: x\n  evals:\n    runs-on: x\n');
    expect(ciFacts(root)).toEqual([{ id: 'check', name: 'check (Node 22)' }, { id: 'evals', name: 'evals' }]);
  });
  it('spells a matrix name out from the job\'s own matrix list', () => {
    const root = rootWith([
      'jobs:', '  e2e:', '    name: e2e (${{ matrix.project }})', '    strategy:', '      fail-fast: false', '      matrix:',
      '        project: [chromium, firefox, webkit]', '    steps:', '      - run: x', '  stage1:', '    name: stage 1', '',
    ].join('\n'));
    expect(ciFacts(root)).toEqual([{ id: 'e2e', name: 'e2e (chromium, firefox, webkit)' }, { id: 'stage1', name: 'stage 1' }]);
  });
  it('reads the real ci.yml without a template left in any name', () => {
    const real = ciFacts(join(import.meta.dirname, '..', '..'));
    expect(real.map((j) => j.id)).toEqual(['check', 'e2e', 'stage1', 'secrets', 'evals', 'coverage']);
    for (const j of real) expect(j.name, j.id).not.toContain('${{');
  });
});
