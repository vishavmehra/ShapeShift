/**
 * Builds the render fixture before the specs run: the catalog stylesheet (imports inlined, as
 * tools/build-core.mjs does) and the page bundle. Output goes to fixture/dist (git-ignored) and is
 * deleted and rebuilt on every run. Equivalent commands, from the repository root:
 *   npx esbuild packages/core/src/catalog/catalog.css --bundle --outfile=packages/core/test/compile/fixture/dist/shapeshift.css
 *   npx esbuild packages/core/test/compile/fixture/entry.ts --bundle --format=iife --target=es2022 \
 *     --outfile=packages/core/test/compile/fixture/dist/render.js
 */
import type { FullConfig } from '@playwright/test';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const dir = config.rootDir.replaceAll('\\', '/');
  rmSync(`${dir}/fixture/dist`, { recursive: true, force: true });
  mkdirSync(`${dir}/fixture/dist`, { recursive: true });
  copyFileSync(`${dir}/../../../../node_modules/axe-core/axe.min.js`, `${dir}/fixture/dist/axe.min.js`); // for the axe specs
  const shared = { bundle: true, logLevel: 'warning' as const };
  await build({ ...shared, entryPoints: [`${dir}/../../src/catalog/catalog.css`], outfile: `${dir}/fixture/dist/shapeshift.css` });
  await build({
    ...shared,
    entryPoints: [`${dir}/fixture/entry.ts`],
    format: 'iife',
    target: 'es2022',
    loader: { '.svg': 'dataurl' },
    outfile: `${dir}/fixture/dist/render.js`,
  });
}
