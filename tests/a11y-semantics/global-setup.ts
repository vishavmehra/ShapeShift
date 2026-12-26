/** Builds the fixture bundle (the catalog, axe-core, the keyboard adapter) before the specs run: fixture/dist/ is ignored by git. */
import type { FullConfig } from '@playwright/test';
import { build } from 'esbuild';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const dir = config.rootDir.replaceAll('\\', '/');
  await build({
    entryPoints: [`${dir}/fixture/entry.ts`],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: `${dir}/fixture/dist/a11y.js`,
    logLevel: 'warning',
  });
}
