/**
 * Builds the keyboard fixture before the specs run: the catalog stylesheet and the page bundle go to
 * fixture/dist (git-ignored), deleted and rebuilt on every run. Same recipe as test/compile/global-setup.ts.
 */
import type { FullConfig } from '@playwright/test';
import { mkdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const dir = config.rootDir.replaceAll('\\', '/');
  rmSync(`${dir}/fixture/dist`, { recursive: true, force: true });
  mkdirSync(`${dir}/fixture/dist`, { recursive: true });
  const shared = { bundle: true, logLevel: 'warning' as const };
  await build({ ...shared, entryPoints: [`${dir}/../../src/catalog/catalog.css`], outfile: `${dir}/fixture/dist/shapeshift.css` });
  await build({
    ...shared,
    entryPoints: [`${dir}/fixture/entry.ts`],
    format: 'iife',
    target: 'es2022',
    loader: { '.svg': 'dataurl' },
    outfile: `${dir}/fixture/dist/keyboard.js`,
  });
}
