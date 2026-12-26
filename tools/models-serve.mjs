#!/usr/bin/env node
// `npm run models:serve` (gaps T-563; models.md 11D "Running models locally"). Makes the model files available to a local page the way the live site has them
// (D-182): from the site's OWN origin, under sites/<site>/shapeshift/models/, hash-checked against tools/models.lock.json. There is no second server and no
// mirror on another port, so a page that loads a model locally exercises the same-origin fetch and the same CSP (`connect-src 'self'`) as production.
//   npm run models:serve                      the hotel, port 8790
//   npm run models:serve -- taxi --port 8795  another site or port
//   npm run models:serve -- --offline         no download: verify what is already there (tools/fetch-models.mjs --check) and serve it
// Steps: 1. tools/fetch-models.mjs (downloads what the lock lists and is missing, checks size and SHA-256, copies it into each site that offers it; exit 1 on any
// mismatch and nothing is served); 2. tools/serve-site.mjs for the chosen site: its files plus the response headers its own `_headers` asks Pages for, on
// 127.0.0.1 only. Needs `npm run sites:build` first for the engine files (the same rule as `npm run dev`). Ctrl+C stops it; no background process is left.
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listSites, sitesDirOf } from './lib/sites.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PORT = 8790; // the port the older plan gave its mirror; the page and its models are one origin now
export const USAGE = 'Usage: npm run models:serve -- [site] [--port N] [--offline]';

/**
 * What to run, from the command line and the site names there are. Pure.
 * @returns {{ error: string } | { site: string, port: number, offline: boolean }}
 */
export function planServe(argv, sites) {
  const args = [...argv];
  const offlineAt = args.indexOf('--offline');
  const offline = offlineAt >= 0;
  if (offline) args.splice(offlineAt, 1);
  const portAt = args.indexOf('--port');
  const port = portAt >= 0 ? Number(args.splice(portAt, 2)[1]) : DEFAULT_PORT;
  const [site = sites.includes('hotel') ? 'hotel' : sites[0], extra] = args;
  if (!Number.isInteger(port) || port < 0 || port > 65535) return { error: `${USAGE}\nThe port must be a whole number from 0 to 65535.` };
  if (extra !== undefined || site === undefined || !sites.includes(site)) return { error: `${USAGE}\nSites here: ${sites.join(', ') || '(none)'}` };
  return { site, port, offline };
}

async function main(argv) {
  const root = resolve(here, '..');
  const dir = sitesDirOf(root);
  const plan = planServe(argv, listSites(dir));
  if ('error' in plan) {
    console.error(plan.error);
    return 2;
  }
  const fetched = spawnSync(process.execPath, [join(here, 'fetch-models.mjs'), ...(plan.offline ? ['--check'] : [])], { stdio: 'inherit' });
  if (fetched.status !== 0) {
    console.error('models:serve: the model files do not match tools/models.lock.json, so nothing is served');
    return 1;
  }
  const child = spawn(process.execPath, [join(here, 'serve-site.mjs'), join(dir, plan.site), '--port', String(plan.port)], { stdio: 'inherit' });
  return new Promise((done) => child.on('close', (code) => done(code ?? 1)));
}

// Importing the file (the test does) must not start anything.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
