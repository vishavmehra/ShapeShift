/**
 * Builds the test bundle (sandbox adapter), copies axe-core from node_modules, and serves the
 * fixture over http with the hotel's real Content-Security-Policy, before the specs run.
 * Equivalent shell build, from the repository root:
 *   npx esbuild packages/core/test/audit/fixture/entry.ts --bundle --format=iife \
 *     --target=es2022 --outfile=packages/core/test/audit/fixture/dist/audit.js
 * Output goes to fixture/dist/, which .gitignore already excludes (dist/). Every Playwright run
 * deletes and rebuilds it here, so nothing in dist/ is ever built by hand.
 *
 * The page must be http(s), not file:, because the sandbox only loads audit-axe.js from the SAME
 * ORIGIN (D-77), and a file: page has an opaque origin. The server sets the CSP of the hotel pages
 * (sites/hotel/_headers, the /room* rule): script-src 'self', require-trusted-types-for 'script',
 * trusted-types agentify-website ss-audit-axe. The origin reaches the specs as SS_AUDIT_ORIGIN.
 */
import type { FullConfig } from '@playwright/test';
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';
import { startServer } from './serve.mjs';

export default async function globalSetup(config: FullConfig): Promise<() => Promise<void>> {
  const dir = config.rootDir.replaceAll('\\', '/');
  const root = `${dir}/../../../..`;
  // Start clean so a stale bundle (for example one built before a thresholds change) never runs.
  rmSync(`${dir}/fixture/dist`, { recursive: true, force: true });
  // The self-hosted axe script the frame loads: the file the site ships as audit-axe.js (D-77).
  mkdirSync(`${dir}/fixture/dist`, { recursive: true });
  copyFileSync(`${root}/node_modules/axe-core/axe.min.js`, `${dir}/fixture/dist/audit-axe.js`);
  // The real catalog stylesheets (catalog.css @imports the rest), for the frame to link as the page does.
  mkdirSync(`${dir}/fixture/dist/css`, { recursive: true });
  for (const f of readdirSync(`${dir}/../../src/catalog`).filter((n) => n.endsWith('.css'))) {
    copyFileSync(`${dir}/../../src/catalog/${f}`, `${dir}/fixture/dist/css/${f}`);
  }
  await build({
    entryPoints: [`${dir}/fixture/entry.ts`],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: `${dir}/fixture/dist/audit.js`,
    logLevel: 'warning',
  });
  // The engine bundle the frame runs to define the catalog in its own realm (D-77, dom-sandbox
  // `catalogUrl`): the real src/index.ts, as tools/build-core.mjs builds it, but not minified.
  await build({
    entryPoints: [`${dir}/../../src/index.ts`],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    outfile: `${dir}/fixture/dist/shapeshift.js`,
    logLevel: 'warning',
  });
  const server = await startServer({ base: `${dir}/fixture`, headersFile: `${root}/sites/hotel/_headers` });
  process.env['SS_AUDIT_ORIGIN'] = server.origin;
  process.env['SS_AUDIT_CSP'] = server.csp;
  return server.close;
}
