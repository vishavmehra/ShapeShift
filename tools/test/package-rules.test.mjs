// R8: the proxy handles keys, so it has no npm dependencies (docs/dependencies.md §5).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../../packages/proxy/package.json', import.meta.url), 'utf8'));

it('packages/proxy declares no runtime dependencies', () => {
  for (const key of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies']) {
    expect(pkg[key], key).toBeUndefined();
  }
});

// Dependency risk register (T-618, T-583): every dependency is an exact version, so a registry change cannot move what ships, and the
// pinned axe-core (the audit gate's engine) is the version the shipped notices name.
const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const manifests = ['package.json', 'packages/core/package.json', 'packages/cli/package.json', 'packages/proxy/package.json'];

it('every dependency in every package.json is an exact version', () => {
  for (const file of manifests) {
    const p = JSON.parse(read(file));
    for (const key of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      for (const [name, range] of Object.entries(p[key] ?? {})) expect(range, `${file} ${key} ${name}`).toMatch(/^\d+\.\d+\.\d+(?:-[\w.]+)?$/);
    }
  }
});

it('the axe-core the engine ships is the version THIRD_PARTY.txt names', () => {
  const { dependencies } = JSON.parse(read('packages/core/package.json'));
  expect(dependencies['axe-core']).toBeDefined();
  expect(read('THIRD_PARTY.txt')).toContain(`axe-core ${dependencies['axe-core']}\n`);
});
