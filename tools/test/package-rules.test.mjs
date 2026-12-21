// R8: the proxy handles keys, so it has no npm dependencies (docs/dependencies.md §5).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../../packages/proxy/package.json', import.meta.url), 'utf8'));

it('packages/proxy declares no runtime dependencies', () => {
  for (const key of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies']) {
    expect(pkg[key], key).toBeUndefined();
  }
});
