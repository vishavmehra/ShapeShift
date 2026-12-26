/**
 * Builds the fixture bundle (tests/speech/fixture/dist/speech.js, git-ignored) before the specs run: the catalog, the
 * speech controller, a fake synthesis and axe-core. Equivalent shell command, from the repository root:
 *   npx esbuild tests/speech/fixture/entry.ts --bundle --format=iife --target=es2022 \
 *     --outfile=tests/speech/fixture/dist/speech.js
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
    outfile: `${dir}/fixture/dist/speech.js`,
    logLevel: 'warning',
  });
}
