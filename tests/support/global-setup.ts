/**
 * Builds the seam test page's bundle (tests/seams/entry.ts) before the e2e specs run. Equivalent
 * shell command, from the repository root:
 *   npx esbuild tests/seams/entry.ts --bundle --format=iife --global-name=ShapeshiftCore \
 *     --target=es2022 --outfile=tests/seams/dist/core.js
 * The output goes to tests/seams/dist/, which .gitignore already excludes (dist/).
 */
import type { FullConfig } from '@playwright/test';
import { build } from 'esbuild';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const root = (config.configFile ?? '').replaceAll('\\', '/').replace(/\/[^/]+$/, '');
  if (root === '') throw new Error('global setup: the config file path is unknown');
  await build({
    entryPoints: [`${root}/tests/seams/entry.ts`],
    bundle: true,
    format: 'iife',
    globalName: 'ShapeshiftCore',
    target: 'es2022',
    outfile: `${root}/tests/seams/dist/core.js`,
    logLevel: 'warning',
  });
}
