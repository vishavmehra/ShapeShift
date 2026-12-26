/**
 * Builds the render fixture for merged.pw.ts into merged/fixture (git-ignored `dist/`), from the compile fixture's
 * entry and host page, so a run here never deletes the fixture that test:render is using.
 */
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import type { FullConfig } from '@playwright/test';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const dir = config.rootDir.replaceAll('\\', '/');
  const compile = `${dir}/../../compile/fixture`;
  rmSync(`${dir}/fixture`, { recursive: true, force: true });
  mkdirSync(`${dir}/fixture/dist`, { recursive: true });
  // The host page, with its script and style next to it, so everything generated sits under the ignored dist/.
  writeFileSync(`${dir}/fixture/dist/index.html`, readFileSync(`${compile}/index.html`, 'utf8').replaceAll('./dist/', './'));
  copyFileSync(`${dir}/../../../../../node_modules/axe-core/axe.min.js`, `${dir}/fixture/dist/axe.min.js`);
  const shared = { bundle: true, logLevel: 'warning' as const };
  await build({ ...shared, entryPoints: [`${dir}/../../../src/catalog/catalog.css`], outfile: `${dir}/fixture/dist/shapeshift.css` });
  await build({ ...shared, entryPoints: [`${compile}/entry.ts`], format: 'iife', target: 'es2022', loader: { '.svg': 'dataurl' }, outfile: `${dir}/fixture/dist/render.js` });
}
