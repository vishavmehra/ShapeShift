// Every folder under sites/ with an agent-manifest.json is a site: sites-build, the Stage 1
// rehearsal and the runtime integrity check all cover it. Fixtures stand in for sites/taxi and
// sites/steward until they exist.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { listSites } from '../lib/sites.mjs';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-sites-'));
  scratch.push(dir);
  return dir;
};
const write = (dir, rel, text) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
const sha = (text) => createHash('sha256').update(text).digest('hex');
const run = (script, args, env = {}) => {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

/** A sites folder with three sites, a folder that is not a site, and a stray file. */
function fixtureSites() {
  const dir = tmp();
  for (const name of ['taxi', 'hotel', 'steward']) write(dir, `${name}/agent-manifest.json`, '{}');
  write(dir, 'drafts/index.html', '<h1>no manifest</h1>');
  write(dir, 'README.txt', 'a file, not a site');
  return dir;
}

describe('which folders are sites', () => {
  it('lists every folder with an agent-manifest.json, sorted, and nothing else', () => {
    expect(listSites(fixtureSites())).toEqual(['hotel', 'steward', 'taxi']);
    expect(listSites(join(tmpdir(), 'ss-does-not-exist'))).toEqual([]);
  });

  it.each(['sites-build.mjs', 'stage1-rehearsal.mjs'])('%s takes that list, with no clone and no Chrome needed for --list', (script) => {
    const r = run(join(tools, script), ['--list'], { SHAPESHIFT_SITES_DIR: fixtureSites(), AGENTIC_WEB_CLONE: tmp() });
    expect(r.code).toBe(0);
    expect(r.out.trim().split('\n')).toEqual(['hotel', 'steward', 'taxi']);
  });

  it('the rehearsal narrows to STAGE1_SITES and refuses a name that is not a site', () => {
    const env = { SHAPESHIFT_SITES_DIR: fixtureSites(), STAGE1_SITES: 'taxi, hotel' };
    expect(run(join(tools, 'stage1-rehearsal.mjs'), ['--list'], env).out.trim().split('\n')).toEqual(['hotel', 'taxi']);
    const bad = run(join(tools, 'stage1-rehearsal.mjs'), ['--list'], { ...env, STAGE1_SITES: 'drafts' });
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/"drafts", which is not a site/);
  });

  it.each(['sites-build.mjs', 'stage1-rehearsal.mjs'])('%s fails, instead of passing vacuously, when there is no site', (script) => {
    const r = run(join(tools, script), [], { SHAPESHIFT_SITES_DIR: tmp() });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/no folder with an agent-manifest\.json/);
  });
});

describe('runtime integrity covers every site', () => {
  // A throwaway repo root holding a copy of the checker, a pin for one runtime file and the given sites.
  function integrity(sites) {
    const root = tmp();
    mkdirSync(join(root, 'tools'));
    cpSync(join(tools, 'check-runtime-integrity.mjs'), join(root, 'tools/check-runtime-integrity.mjs'));
    write(root, 'tools/runtime-integrity.json', JSON.stringify({ upstream: 'https://example.invalid/x', commit: 'c'.repeat(40), sourceDir: 'runtime', files: { 'engine.js': sha('engine\n') } }));
    for (const [name, files] of Object.entries(sites)) {
      write(root, `sites/${name}/agent-manifest.json`, '{}');
      for (const [rel, text] of Object.entries(files)) write(root, `sites/${name}/runtime/${rel}`, text);
    }
    return run(join(root, 'tools/check-runtime-integrity.mjs'), []);
  }
  const good = { 'engine.js': 'engine\n' };

  it('passes when every site vendors the pinned runtime', () => {
    const r = integrity({ hotel: good, taxi: good, steward: good });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/3 runtime dir/);
  });
  it('fails on one site whose runtime differs by a byte, naming it', () => {
    const r = integrity({ hotel: good, taxi: { 'engine.js': 'engine!\n' } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/sites\/taxi\/runtime/);
  });
  it('fails on a site with an agent-manifest.json and no runtime/ folder', () => {
    const r = integrity({ hotel: good, steward: {} });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/sites\/steward has an agent-manifest\.json but no runtime/);
  });
});
