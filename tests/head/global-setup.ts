/**
 * Before the specs: build the fixture page (tests/head/dist, git-ignored), build the head chunk next to it,
 * and make sure the models are in models/head (tools/fetch-models.mjs; it downloads once and verifies SHA-256).
 * Anything that cannot be had (no @mediapipe/tasks-vision installed, no network for the first download) is
 * printed here and makes the specs that need it skip with that reason; a hash mismatch fails the run.
 */
import type { FullConfig } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const dir = config.rootDir.replaceAll('\\', '/');
  const root = `${dir}/../..`;
  rmSync(`${dir}/dist`, { recursive: true, force: true });
  mkdirSync(`${dir}/dist/shapeshift`, { recursive: true });
  await build({ entryPoints: [`${dir}/fixture/page.ts`], outfile: `${dir}/dist/page.js`, bundle: true, format: 'esm', target: 'es2022', logLevel: 'warning' });
  await build({ entryPoints: [`${dir}/fixture/control.ts`], outfile: `${dir}/dist/control.js`, bundle: true, format: 'esm', target: 'es2022', logLevel: 'warning' });
  await build({ entryPoints: [`${dir}/fixture/leah.ts`], outfile: `${dir}/dist/leah.js`, bundle: true, format: 'esm', target: 'es2022', logLevel: 'warning' });
  await build({ entryPoints: [`${root}/packages/core/src/catalog/catalog.css`], outfile: `${dir}/dist/shapeshift/shapeshift.css`, bundle: true, logLevel: 'warning' });

  const node = (script: string, args: string[]): { code: number; out: string } => {
    const r = spawnSync('node', [`${root}/${script}`, ...args], { encoding: 'utf8' });
    return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}`.trim() };
  };
  const chunk = node('packages/core/head-entry/build.mjs', ['--out', `${dir}/dist/shapeshift/shapeshift-head.js`]);
  console.log(chunk.out);
  if (chunk.code !== 0) throw new Error('the head chunk did not build');

  const models = node('tools/fetch-models.mjs', ['--feature', 'head']);
  console.log(models.out.split('\n').slice(-4).join('\n'));
  if (models.code !== 0 && /SHA-256|bytes, the lock|JS and WASM must match/.test(models.out)) throw new Error('a model file does not match tools/models.lock.json');
}
