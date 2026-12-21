#!/usr/bin/env node
// npm run conformance (CLAUDE.md §8.1): checks our sites against the pinned upstream agentic-web
// with the upstream skill's own scripts. Zero dependencies.
//
//   1. runtime integrity   vendored sites/*/runtime/ matches tools/runtime-integrity.json
//   2. pinned clone        the clone is exactly the pinned commit, no local changes
//   3. the pin is real     the JSON lists exactly the files of upstream's runtime folder
//   4. build_network.mjs --check   each site's network and discovery files are up to date
//   5. check_partner.mjs   for each partner network a site calls; skipped when it calls none, and while the
//                          production partners are not deployed (SS_PARTNERS_LIVE=1 turns it on)
//
// The clone is read only. Get it with `bash tools/fetch-upstream.sh <dir>` and point
// AGENTIC_WEB_CLONE at it (default: .cache/agentic-web). Nothing from it is copied into the repo.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { partnerPlan } from './lib/partners.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pin = JSON.parse(readFileSync(join(root, 'tools/runtime-integrity.json'), 'utf8'));
const clone = resolve(root, process.env.AGENTIC_WEB_CLONE ?? '.cache/agentic-web');
const skill = join(clone, 'skills/agentify-website');
const MAX_LINES = 40;
const tally = { ok: 0, skipped: 0, FAIL: 0 };

function report(status, name, detail = '') {
  tally[status] += 1;
  console.log(`${status.padEnd(7)} ${name}${detail && status !== 'FAIL' ? ` (${detail})` : ''}`);
  if (status === 'FAIL' && detail) {
    const lines = detail.trim().split('\n');
    for (const line of lines.slice(0, MAX_LINES)) console.log(`          ${line}`);
    if (lines.length > MAX_LINES) console.log(`          ... ${lines.length - MAX_LINES} more line(s)`);
  }
}

function node(script, args, cwd = root) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
const integrity = (args) => node(join(root, 'tools/check-runtime-integrity.mjs'), args);

// 1. Vendored runtime against the pin. Needs no clone.
{
  const r = integrity([]);
  report(r.code === 0 ? 'ok' : 'FAIL', 'runtime integrity', r.code === 0 ? r.out.trim() : r.out);
}

// 2. The clone is the pin.
const git = (...args) => execFileSync('git', ['-C', clone, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let cloneUsable = false;
try {
  const head = git('rev-parse', 'HEAD');
  const dirty = git('status', '--porcelain');
  if (head !== pin.commit) report('FAIL', 'pinned clone', `${clone} is at ${head}, the pin is ${pin.commit}`);
  else if (dirty) report('FAIL', 'pinned clone', `${clone} has local changes:\n${dirty}`);
  else if (!existsSync(join(skill, 'scripts/build_network.mjs'))) report('FAIL', 'pinned clone', `${skill}/scripts/build_network.mjs is missing`);
  else {
    report('ok', 'pinned clone', `${pin.commit.slice(0, 12)} at ${clone}`);
    cloneUsable = true;
  }
} catch {
  report('FAIL', 'pinned clone', `no git checkout at ${clone}. Run: bash tools/fetch-upstream.sh <dir>, then set AGENTIC_WEB_CLONE=<dir>`);
}

if (cloneUsable) {
  // 3. The pin lists upstream's files and hashes, so "matches the pin" means "is upstream".
  const r = integrity(['--against', join(clone, pin.sourceDir)]);
  report(r.code === 0 ? 'ok' : 'FAIL', 'pin matches upstream', r.code === 0 ? r.out.trim().replace(/^OK: /, '') : r.out);

  // 4 and 5. Per site, with the skill's scripts.
  const sitesDir = join(root, 'sites');
  const sites = existsSync(sitesDir) ? readdirSync(sitesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];
  for (const site of sites) {
    const dir = join(sitesDir, site);
    const hocons = readdirSync(dir).filter((f) => f.endsWith('.hocon'));
    if (hocons.length === 0) report('skipped', `sites/${site}`, 'no .hocon network yet');
    for (const hocon of hocons) {
      const manifest = existsSync(join(dir, 'agent-manifest.json')) ? ['--manifest', 'agent-manifest.json'] : [];
      const build = node(join(skill, 'scripts/build_network.mjs'), [hocon, ...manifest, '--check'], dir);
      report(build.code === 0 ? 'ok' : 'FAIL', `build_network --check sites/${site}/${hocon}`, build.code === 0 ? 'up to date' : build.out);
      for (const warning of build.out.split('\n').filter((l) => l.startsWith('WARNING:'))) console.log(`          ${warning}`);

      const partners = [...build.out.matchAll(/^Partner tools: \S+ -> (\S+)/gm)].map((m) => m[1]);
      if (partners.length === 0) {
        report('skipped', `check_partner sites/${site}`, 'this network calls no partner site; the script reads a partner\'s published files over the network');
      }
      for (const url of partners) {
        const plan = partnerPlan(url);
        if (!plan.run) {
          report('skipped', `check_partner ${url}`, plan.reason);
          continue;
        }
        const check = node(join(skill, 'scripts/check_partner.mjs'), [url]);
        report(check.code === 0 ? 'ok' : 'FAIL', `check_partner ${url}`, check.code === 0 ? '' : check.out);
      }
    }
  }
}

console.log(`\nconformance: ${tally.ok} ok, ${tally.skipped} skipped, ${tally.FAIL} failed`);
process.exitCode = tally.FAIL === 0 ? 0 : 1;
