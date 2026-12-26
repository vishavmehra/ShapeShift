/**
 * Before the specs: build the proof page (tests/voice/dist, git-ignored), the voice chunk and its worker next to it, and
 * the stylesheet; and make sure the model files are in models/voice (tools/fetch-models.mjs downloads once and verifies
 * SHA-256). A model that cannot be had (no network for the first download) makes only the specs that need it skip,
 * with that reason; a hash mismatch fails the run.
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
  await build({ entryPoints: [`${root}/packages/core/src/catalog/catalog.css`], outfile: `${dir}/dist/shapeshift/shapeshift.css`, bundle: true, logLevel: 'warning' });

  const node = (script: string, args: string[]): { code: number; out: string } => {
    const r = spawnSync('node', [`${root}/${script}`, ...args], { encoding: 'utf8' });
    return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}`.trim() };
  };
  const chunk = node('packages/core/voice-entry/build.mjs', ['--out-dir', `${dir}/dist/shapeshift`]);
  console.log(chunk.out);
  if (chunk.code !== 0) throw new Error('the voice chunk did not build');

  const models = node('tools/fetch-models.mjs', ['--feature', 'voice']);
  console.log(models.out.split('\n').slice(-3).join('\n'));
  if (models.code !== 0 && /SHA-256|bytes, the lock|JS and WASM must match/.test(models.out)) throw new Error('a model file does not match tools/models.lock.json');
}
