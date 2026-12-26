/**
 * Builds the fixture bundle (the whole catalog, the four components of this feature, axe-core) before the specs run.
 * Output goes to fixture/dist/, which .gitignore excludes.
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
    outfile: `${dir}/fixture/dist/one-step.js`,
    logLevel: 'warning',
  });
}
