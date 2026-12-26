/** Before the specs: bundle the fixture page (control surface + catalog + axe-core) into tests/onboarding/dist (git-ignored). */
import type { FullConfig } from '@playwright/test';
import { build } from 'esbuild';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const dir = config.rootDir.replaceAll('\\', '/');
  await build({
    entryPoints: [`${dir}/fixture/page.ts`],
    outfile: `${dir}/dist/page.js`,
    bundle: true,
    format: 'esm',
    target: 'es2022',
    logLevel: 'warning',
  });
}
