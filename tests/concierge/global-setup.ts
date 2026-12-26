/**
 * Before the specs: bundle the fixture entry (the catalog, the Concierge and axe-core) into fixture/dist/concierge.js,
 * which .gitignore already excludes (dist/). Equivalent shell command, from the repository root:
 *   npx esbuild tests/concierge/fixture/entry.ts --bundle --format=iife --target=es2022 \
 *     --outfile=tests/concierge/fixture/dist/concierge.js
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
    outfile: `${dir}/fixture/dist/concierge.js`,
    logLevel: 'warning',
  });
}
