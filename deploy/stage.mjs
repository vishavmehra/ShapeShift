#!/usr/bin/env node
// Builds what one Cloudflare Pages project receives, checks it offline, and (with --deploy) uploads it.
//   node deploy/stage.mjs                    stage and check every site (a folder under sites/ with an agent-manifest.json)
//   node deploy/stage.mjs hotel taxi         only these
//   node deploy/stage.mjs hotel --deploy     then `wrangler pages deploy` from the staged folder (needs a Cloudflare login)
//   flags: --branch <name> (default main, the production branch; any other name stages a PREVIEW: each page policy also gets a Report-Only copy without 'unsafe-inline', T-615), --allow-dirty (deploy from an uncommitted tree)
// Output, per site, in dist/deploy/<site>/ (dist/ is gitignored):
//   wrangler.toml   a copy of deploy/pages/<site>.toml
//   functions/      a copy of packages/proxy/functions   } `wrangler pages deploy` reads ./functions from its working
//   src/            a copy of packages/proxy/src          } directory; the functions import ../src, so it comes along
//   site/           sites/<site> without test/ and node_modules/, plus _routes.json from packages/proxy
// One folder per site, so each project has its own name and variables and /llm/v1 stays same-origin: the Functions run
// inside the project that serves the pages. Run `npm run sites:build` first (the engine files are generated, D-80).
// Offline checks: engine files present, built for production with faults off (build-info.json), every model file the lock lists for the site
// is there and intact (the same check as `node tools/fetch-models.mjs --check`: the page loads them from its own origin, D-182), no dev origin in any served file (the pinned runtime is exempt), Pages limits.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_INFO_FILE, liveBundleProblems } from '../tools/lib/build-env.mjs';
import { bundleSizeProblems } from '../tools/lib/bundle-budget.mjs';
import { isTextFile } from '../tools/lib/dev-origins.mjs';
import { siteModelProblems } from '../tools/lib/models-lock.mjs';
import { listSites } from '../tools/lib/sites.mjs';
import { DEV_ORIGIN, isRuntimeFile, mb, parseHeaders, walk, withReportOnly } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROXY = join(ROOT, 'packages/proxy');
// Cloudflare Pages limits (constraints.md section 3, F-04; wrangler 4.176.0 validate): one file, files per deployment,
// _headers rules and line length, _routes.json rules and rule length. VERIFY IN CLOUDFLARE: current plan limits.
const LIMIT = { fileBytes: 25 * 1024 * 1024, files: 20_000, headerRules: 100, headerLine: 2000, routeRules: 100, routeRule: 100 };
const ENGINE_FILES = ['shapeshift.js', 'shapeshift.css', 'audit-axe.js', 'catalog.schema.json', 'en.json'];

export const outDir = (site) => join(ROOT, 'dist', 'deploy', site);

/** The Pages production branch. Any other branch is a preview deployment (T-615: it also reports inline styles, lib.mjs `withReportOnly`). */
export const PRODUCTION_BRANCH = 'main';

/** Copies one site into dist/deploy/<site> and returns the problems found (empty = ready). */
export function stage(site, { branch = PRODUCTION_BRANCH } = {}) {
  const problems = [];
  const src = join(ROOT, 'sites', site);
  const toml = join(ROOT, 'deploy', 'pages', `${site}.toml`);
  if (!existsSync(toml)) problems.push(`deploy/pages/${site}.toml is missing`);
  for (const f of ENGINE_FILES) {
    if (!existsSync(join(src, 'shapeshift', f))) problems.push(`sites/${site}/shapeshift/${f} is missing: run npm run sites:build`);
  }
  // NEW-22: a bundle built with faults allowed would honour ?ss_fault and ?ss_session on the live origin (security.md AC-06). The build writes
  // what it allowed beside the bundle (tools/lib/build-env.mjs); a missing or non-production record stops the deploy here, before any copy.
  const info = join(src, 'shapeshift', BUILD_INFO_FILE);
  for (const why of liveBundleProblems(existsSync(info) ? readFileSync(info, 'utf8') : undefined)) {
    problems.push(`sites/${site}/shapeshift: ${why}. Run SS_ENV=production npm run sites:build`);
  }
  // NEW-40: the size budget binds the production build only, and this is where it binds for what goes live: the file as a visitor would receive it.
  for (const why of bundleSizeProblems(join(src, 'shapeshift'))) problems.push(`sites/${site}/shapeshift/${why}`);
  // A site that offers a model feature (tools/models.lock.json lists it) must ship the files: a voice or head control that finds none fails for the visitor.
  // Only paths and reasons are printed. SHAPESHIFT_MODELS_LOCK is the same test override fetch-models.mjs reads.
  const lock = JSON.parse(readFileSync(resolve(process.env.SHAPESHIFT_MODELS_LOCK ?? join(ROOT, 'tools/models.lock.json')), 'utf8'));
  for (const why of siteModelProblems(lock, join(ROOT, 'sites'), site)) problems.push(`${why}. Run npm run models:fetch`);
  if (problems.length > 0) return { problems, files: [] };

  const out = outDir(site);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'site'), { recursive: true });
  cpSync(src, join(out, 'site'), { recursive: true, filter: (p) => !/^[\\/](test|node_modules)([\\/]|$)/.test(p.slice(src.length)) });
  cpSync(join(PROXY, '_routes.json'), join(out, 'site', '_routes.json'));
  cpSync(join(PROXY, 'functions'), join(out, 'functions'), { recursive: true });
  cpSync(join(PROXY, 'src'), join(out, 'src'), { recursive: true });
  cpSync(toml, join(out, 'wrangler.toml'));

  const dir = join(out, 'site');
  if (branch !== PRODUCTION_BRANCH) writeFileSync(join(dir, '_headers'), withReportOnly(readFileSync(join(dir, '_headers'), 'utf8'))); // the staged copy only, never sites/<site>/_headers
  const files = walk(dir);
  if (files.length > LIMIT.files) problems.push(`${files.length} files, over the Pages limit of ${LIMIT.files}`);
  for (const f of files) {
    const bytes = statSync(join(dir, f)).size;
    if (bytes > LIMIT.fileBytes) problems.push(`${f} is ${mb(bytes)}, over the Pages limit of ${mb(LIMIT.fileBytes)}`);
    if (isRuntimeFile(f) || !isTextFile(f)) continue;
    const at = readFileSync(join(dir, f), 'utf8').split('\n').findIndex((line) => DEV_ORIGIN.test(line));
    if (at >= 0) problems.push(`${f}:${at + 1} names a development origin (D-134)`);
  }
  const rules = parseHeaders(readFileSync(join(dir, '_headers'), 'utf8'));
  if (rules.length > LIMIT.headerRules) problems.push(`_headers has ${rules.length} rules, over ${LIMIT.headerRules}`);
  const longest = Math.max(...readFileSync(join(dir, '_headers'), 'utf8').split(/\r?\n/).map((l) => l.length));
  if (longest > LIMIT.headerLine) problems.push(`_headers has a line of ${longest} characters, over ${LIMIT.headerLine}`);
  const routes = JSON.parse(readFileSync(join(dir, '_routes.json'), 'utf8'));
  const patterns = [...routes.include, ...routes.exclude];
  if (patterns.length > LIMIT.routeRules) problems.push(`_routes.json has ${patterns.length} rules, over ${LIMIT.routeRules}`);
  if (patterns.some((p) => p.length > LIMIT.routeRule)) problems.push(`_routes.json has a rule longer than ${LIMIT.routeRule} characters`);
  return { problems, files, dir };
}

function report(site, { files, dir }) {
  const sizes = files.map((f) => [f, statSync(join(dir, f)).size]).sort((a, b) => b[1] - a[1]);
  const total = sizes.reduce((sum, [, n]) => sum + n, 0);
  console.log(`${site}: ${files.length} files, ${mb(total)}; largest ${sizes[0][0]} ${mb(sizes[0][1])} (limit ${mb(LIMIT.fileBytes)} a file)`);
}

function dirty() {
  const r = spawnSync('git', ['status', '--porcelain', '--', 'sites', 'packages/proxy', 'deploy'], { cwd: ROOT, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : 'git status failed';
}

function deploy(site, branch) {
  const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
  const args = [wrangler, 'pages', 'deploy', '--project-name', `shapeshift-${site}`, '--branch', branch, '--commit-dirty=true'];
  console.log(`deploying shapeshift-${site} (branch ${branch}) from dist/deploy/${site}`);
  return spawnSync(process.execPath, args, { cwd: outDir(site), stdio: 'inherit' }).status === 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const take = (flag) => {
    const i = argv.indexOf(flag);
    return i < 0 ? undefined : argv.splice(i, 2)[1];
  };
  const branch = take('--branch') ?? 'main';
  const flag = (name) => argv.includes(name) && argv.splice(argv.indexOf(name), 1).length > 0;
  const doDeploy = flag('--deploy');
  const allowDirty = flag('--allow-dirty');
  const all = listSites(join(ROOT, 'sites'));
  const sites = argv.length > 0 ? argv : all;
  const unknown = sites.filter((s) => !all.includes(s));
  if (unknown.length > 0) {
    console.error(`not a site: ${unknown.join(', ')} (sites: ${all.join(', ')})`);
    process.exit(2);
  }
  let failed = false;
  for (const site of sites) {
    const result = stage(site, { branch });
    if (result.problems.length > 0) {
      failed = true;
      console.error(`${site}: NOT READY\n  ${result.problems.join('\n  ')}`);
    } else report(site, result);
  }
  if (!failed && doDeploy && !allowDirty && dirty()) {
    console.error('refusing to deploy from an uncommitted tree (sites/, packages/proxy/, deploy/); commit first, or pass --allow-dirty');
    failed = true;
  }
  if (!failed && doDeploy) for (const site of sites) failed = !deploy(site, branch) || failed;
  process.exit(failed ? 1 : 0);
}
