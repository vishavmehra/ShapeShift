/**
 * Builds the test bundle (sandbox adapter) and copies axe-core from node_modules before the specs run.
 * Equivalent shell command, from the repository root:
 *   npx esbuild packages/core/test/audit/fixture/entry.ts --bundle --format=iife \
 *     --target=es2022 --outfile=packages/core/test/audit/fixture/dist/audit.js
 * Output goes to fixture/dist/, which .gitignore already excludes (dist/). Every Playwright run
 * deletes and rebuilds it here, so nothing in dist/ is ever built by hand.
 */
import type { FullConfig } from '@playwright/test';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const dir = config.rootDir.replaceAll('\\', '/');
  // Start clean so a stale bundle (for example one built before a thresholds change) never runs.
  rmSync(`${dir}/fixture/dist`, { recursive: true, force: true });
  // The self-hosted axe script the frame loads (same file the site ships as audit-axe.js).
  mkdirSync(`${dir}/fixture/dist`, { recursive: true });
  copyFileSync(`${dir}/../../../../node_modules/axe-core/axe.min.js`, `${dir}/fixture/dist/axe.min.js`);
  await build({
    entryPoints: [`${dir}/fixture/entry.ts`],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: `${dir}/fixture/dist/audit.js`,
    logLevel: 'warning',
  });
}
