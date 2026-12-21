// Proves the import boundaries in eslint.config.mjs (docs/architecture.md §4.3, §17).
// Every rule has a negative case (must error) and a positive case (must stay clean), so a rule
// that flags everything or nothing both fail here. Uses lintText with virtual paths: no fixture
// files exist on disk, so a normal `npm run lint` never sees a deliberately bad file.
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const eslint = new ESLint({ cwd: root });

async function lint(filePath, code) {
  const [result] = await eslint.lintText(code, { filePath: `${root}${filePath}` });
  // Only boundary rules and parse errors (ruleId null) count, so an unrelated style error cannot
  // make a negative case pass for the wrong reason.
  return result.messages
    .filter((m) => m.ruleId === null || m.ruleId.startsWith('no-restricted-'))
    .map((m) => `${m.ruleId}: ${m.message}`);
}
const RUNTIME_IMPORT = "import { boot } from '../../../../sites/hotel/runtime/engine.js';\nvoid boot;\n";

describe('runtime imports (R1)', () => {
  it('rejects a static runtime import outside ports', async () => {
    const out = await lint('packages/core/src/flow/bad.ts', RUNTIME_IMPORT);
    expect(out.join('\n')).toMatch(/no-restricted-imports: .*Only packages\/core\/src\/ports/);
  });
  it('rejects a dynamic runtime import outside ports', async () => {
    const out = await lint('packages/core/src/flow/bad.ts', "await import('../../../../sites/hotel/runtime/engine.js');\n");
    expect(out.join('\n')).toMatch(/no-restricted-syntax: .*Only packages\/core\/src\/ports/);
  });
  it('rejects a runtime import in cli and in tests', async () => {
    expect(await lint('packages/cli/src/bad.ts', RUNTIME_IMPORT)).not.toEqual([]);
    expect(await lint('packages/core/test/bad.test.ts', RUNTIME_IMPORT)).not.toEqual([]);
  });
  it('allows a runtime import inside ports', async () => {
    expect(await lint('packages/core/src/ports/ok.ts', RUNTIME_IMPORT)).toEqual([]);
  });
});

describe('packages/core is browser-only', () => {
  it.each([
    ["import { readFileSync } from 'node:fs';\nvoid readFileSync;\n", 'node: import'],
    ["import { join } from 'path';\nvoid join;\n", 'bare builtin'],
    ["import { createHash } from 'crypto';\nvoid createHash;\n", 'bare builtin crypto'],
    ["await import('node:crypto');\n", 'dynamic node: import'],
    ["import React from 'react';\nvoid React;\n", 'react'],
    ["import { ref } from 'vue';\nvoid ref;\n", 'vue'],
    ["import { run } from '@shapeshift/cli';\nvoid run;\n", 'cli package'],
    ["import { x } from '../../../proxy/src/index.js';\nvoid x;\n", 'proxy relative'],
  ])('rejects %s (%s)', async (code) => {
    expect(await lint('packages/core/src/flow/bad.ts', code)).not.toEqual([]);
  });
  it('allows node: imports in core tests and in cli', async () => {
    const code = "import { readFileSync } from 'node:fs';\nvoid readFileSync;\n";
    expect(await lint('packages/core/test/ok.test.ts', code)).toEqual([]);
    expect(await lint('packages/cli/src/ok.ts', code)).toEqual([]);
  });
});

describe('catalog and cli boundaries', () => {
  it('rejects catalog importing engine modules, allows siblings', async () => {
    const bad = "import { store } from '../flow/store.js';\nvoid store;\n";
    expect(await lint('packages/core/src/catalog/ss-card.ts', bad)).not.toEqual([]);
    const ok = "import { x } from './helpers.js';\nvoid x;\n";
    expect(await lint('packages/core/src/catalog/ss-card.ts', ok)).toEqual([]);
  });
  it('rejects cli importing core input, output or ports', async () => {
    for (const spec of ['@shapeshift/core/ports', '../../core/src/input/intent-bus.js', '../../core/src/output/speech.js']) {
      expect(await lint('packages/cli/src/bad.ts', `import { x } from '${spec}';\nvoid x;\n`)).not.toEqual([]);
    }
    expect(await lint('packages/cli/src/ok.ts', "import { x } from '@shapeshift/core/compile';\nvoid x;\n")).toEqual([]);
  });
});

describe('core reaches no network, worker or browser storage (S1)', () => {
  it.each([
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'EventSource',
    'Worker',
    'SharedWorker',
    'importScripts',
    'localStorage',
    'sessionStorage',
  ])('rejects %s anywhere under packages/core/src', async (name) => {
    for (const file of ['packages/core/src/flow/bad.ts', 'packages/core/src/ports/bad.ts', 'packages/core/src/steward/bad.ts']) {
      const out = await lint(file, `export const f = () => ${name};\n`);
      expect(out.join('\n')).toMatch(/no-restricted-globals/);
    }
  });
  it.each(['document.cookie', 'navigator.sendBeacon'])('rejects %s', async (expr) => {
    const out = await lint('packages/core/src/ports/bad.ts', `export const f = () => ${expr};\n`);
    expect(out.join('\n')).toMatch(/no-restricted-properties/);
  });
  it('allows the same names in a local variable that shadows nothing global', async () => {
    expect(await lint('packages/core/src/flow/ok.ts', 'export const f = (fetchPlan: number) => fetchPlan;\n')).toEqual([]);
  });
});

describe('pure modules and default exports', () => {
  it.each([
    ['packages/core/src/layout/solver.ts', 'fetch'],
    ['packages/core/src/compile/invariants/i1.ts', 'document'],
    ['packages/core/src/derive/constraints.ts', 'window'],
  ])('%s may not touch %s', async (file, name) => {
    const out = await lint(file, `export const f = () => ${name};\n`);
    expect(out.join('\n')).toMatch(/no-restricted-globals/);
  });
  it('allows fetch outside core (cli, tests)', async () => {
    expect(await lint('packages/cli/src/net.ts', 'export const f = () => fetch;\n')).toEqual([]);
    expect(await lint('packages/core/test/net.test.ts', 'export const f = () => fetch;\n')).toEqual([]);
  });
  it('rejects default exports except in catalog ss-*.ts', async () => {
    const code = 'export default function f() {}\n';
    expect((await lint('packages/core/src/flow/x.ts', code)).join('\n')).toMatch(/no-restricted-exports/);
    expect(await lint('packages/core/src/catalog/ss-card.ts', code)).toEqual([]);
  });
});
