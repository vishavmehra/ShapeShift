/**
 * Builds the fixture bundle (tests/catalog/fixture/dist/contract.js, git-ignored) before the specs run: the catalog, the
 * elements registerCatalog does not define, and axe-core. Equivalent shell command, from the repository root:
 *   npx esbuild tests/catalog/fixture/entry.ts --bundle --format=iife --target=es2022 \
 *     --outfile=tests/catalog/fixture/dist/contract.js
 */
import type { FullConfig } from '@playwright/test';
import { build } from 'esbuild';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const dir = config.rootDir.replaceAll('\\', '/');
  await build({
    entryPoints: [`${dir}/fixture/entry.ts`],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: `${dir}/fixture/dist/contract.js`,
    logLevel: 'warning',
  });
}
