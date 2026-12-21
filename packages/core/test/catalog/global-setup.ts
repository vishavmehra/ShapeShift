/**
 * Builds the test bundle (catalog + axe-core) before the specs run. Equivalent shell command,
 * from the repository root:
 *   npx esbuild packages/core/test/catalog/fixture/entry.ts --bundle --format=iife \
 *     --target=es2022 --outfile=packages/core/test/catalog/fixture/dist/catalog.js
 * Output goes to fixture/dist/, which .gitignore already excludes (dist/).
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
    outfile: `${dir}/fixture/dist/catalog.js`,
    logLevel: 'warning',
  });
}
