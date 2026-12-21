/**
 * Builds the seam test page's bundle (tests/seams/entry.ts) before the e2e specs run. Equivalent
 * shell command, from the repository root:
 *   npx esbuild tests/seams/entry.ts --bundle --format=iife --global-name=ShapeshiftCore \
 *     --target=es2022 --outfile=tests/seams/dist/core.js
 * The output goes to tests/seams/dist/, which .gitignore already excludes (dist/).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { FullConfig } from '@playwright/test';
import { build } from 'esbuild';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const root = (config.configFile ?? '').replaceAll('\\', '/').replace(/\/[^/]+$/, '');
  if (root === '') throw new Error('global setup: the config file path is unknown');
  const built = await build({
    entryPoints: [`${root}/tests/seams/entry.ts`],
    bundle: true,
    format: 'iife',
    globalName: 'ShapeshiftCore',
    target: 'es2022',
    write: false,
    outfile: `${root}/tests/seams/dist/core.js`,
    logLevel: 'warning',
  });
  const text = built.outputFiles[0]?.text ?? '';
  const file = `${root}/tests/seams/dist/core.js`;
  // A run that finds the same bundle on disk leaves it alone: a parallel run may be loading it.
  // ponytail: two runs started right after a source change can still write at once; build per run if it ever bites.
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return;
  mkdirSync(`${root}/tests/seams/dist`, { recursive: true });
  writeFileSync(file, text);
}
