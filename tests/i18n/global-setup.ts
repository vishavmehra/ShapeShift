/**
 * Builds the Hindi fixture before the specs run, as packages/core/test/compile/global-setup.ts does
 * for English: the catalog stylesheet and the page bundle go to fixture/dist (git-ignored, rebuilt
 * on every run). Equivalent commands, from the repository root:
 *   npx esbuild packages/core/src/catalog/catalog.css --bundle --outfile=tests/i18n/fixture/dist/shapeshift.css
 *   npx esbuild tests/i18n/fixture/entry.ts --bundle --format=iife --target=es2022 --outfile=tests/i18n/fixture/dist/render.js
 */
import type { FullConfig } from '@playwright/test';
import { mkdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const dir = config.rootDir.replaceAll('\\', '/');
  rmSync(`${dir}/fixture/dist`, { recursive: true, force: true });
  mkdirSync(`${dir}/fixture/dist`, { recursive: true });
  const shared = { bundle: true, logLevel: 'warning' as const };
  await build({ ...shared, entryPoints: [`${dir}/../../packages/core/src/catalog/catalog.css`], outfile: `${dir}/fixture/dist/shapeshift.css` });
  await build({
    ...shared,
    entryPoints: [`${dir}/fixture/entry.ts`],
    format: 'iife',
    target: 'es2022',
    loader: { '.svg': 'dataurl' },
    outfile: `${dir}/fixture/dist/render.js`,
  });
}
