// tools/lib/prompt-versions.mjs and tools/prompt-versions.mjs (gap T-645; docs/prompts.md 1.2): sites/<site>/prompt-versions.json is generated from the HOCON
// prompt headers and the manifest's front agent, and a stale or hand-edited file is refused. Every rule has a case that must pass and one that must fail.
// Fixture sites are throwaway folders (a manifest, a HOCON file, a built network); the last group runs the real sites.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { LABEL, VERSIONS_FILE, promptVersions, render, staleAll, staleProblems, writeVersions } from '../lib/prompt-versions.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const header = (name, version) => `    # prompt: ${name} v${version} (2026-12-22)\n    # owner: someone\n    # eval: a set\n    # variables: none\n`;
const hocon = (agents) => `{\n  "tools": [\n${agents.map(([agent, name, version]) => `${header(name, version)}    {\n      "name": "${agent}",\n      "instructions": "x"\n    }`).join(',\n')}\n  ]\n}\n`;
const network = (agents) => JSON.stringify({ tools: agents.map(([agent]) => ({ name: agent, instructions: 'x' })) });
const AGENTS = [
  ['front_desk', 'concierge', 3],
  ['rates_desk', 'concierge-rates-desk', 1],
];

/** A site folder `dir/<site>` with a one-network manifest; each part can be replaced or left out (null). */
function site({ name = 'hotel', agents = AGENTS, front = 'front_desk', manifest, hoconText, builtText } = {}) {
  const sites = mkdtempSync(join(tmpdir(), 'ss-pv-'));
  scratch.push(sites);
  const dir = join(sites, name);
  mkdirSync(dir);
  const put = (file, text) => text !== null && writeFileSync(join(dir, file), text);
  put('agent-manifest.json', manifest === undefined ? JSON.stringify({ networks: [{ name: 'net', front_man: front, hocon: './net.network.json' }] }) : manifest);
  put('net.hocon', hoconText === undefined ? hocon(agents) : hoconText);
  put('net.network.json', builtText === undefined ? network(agents) : builtText);
  return { sites, dir };
}
const expected = { v: 1, network: 'net', front: 'concierge v3', prompts: { front_desk: 'concierge v3', rates_desk: 'concierge-rates-desk v1' } };

describe('what the file holds', () => {
  it('v, the network, the front agent label, and one label per agent (sorted by agent name)', () => {
    expect(promptVersions(site().dir)).toEqual({ file: expected, problems: [] });
    expect(Object.keys(promptVersions(site({ agents: [['zeta', 'z-agent', 1], ['alpha', 'a-agent', 2]], front: 'zeta' }).dir).file.prompts)).toEqual(['alpha', 'zeta']);
  });
  it('is written as two-space JSON with one trailing newline and no carriage return', () => {
    const text = render(expected);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).not.toContain('\r');
    expect(text).toContain('\n  "front": "concierge v3",\n');
  });
  it('a header bump changes the label (v3 to v4)', () => {
    const next = promptVersions(site({ agents: [['front_desk', 'concierge', 4], AGENTS[1]] }).dir);
    expect(next.file.front).toBe('concierge v4');
  });
  it('a site with no HOCON file has nothing to label: no file and no problem', () => {
    expect(promptVersions(site({ hoconText: null }).dir)).toEqual({ file: null, problems: [] });
  });
  it('a folder without a manifest, or with no networks, has nothing to label either', () => {
    expect(promptVersions(site({ manifest: '{"networks":[]}' }).dir)).toEqual({ file: null, problems: [] });
    expect(promptVersions(site({ manifest: null }).dir)).toEqual({ file: null, problems: [] });
  });
});

describe('what is refused (and no file is made)', () => {
  const refused = (opts) => promptVersions(site(opts).dir);
  it('an agent without a prompt header', () => {
    const r = refused({ hoconText: hocon([AGENTS[0]]) });
    expect(r.file).toBeNull();
    expect(r.problems.join()).toContain('agent "rates_desk" has no "# prompt:');
  });
  it('two agents with the same label (a span could not tell them apart)', () => {
    const r = refused({ agents: [['a', 'same', 1], ['b', 'same', 1]], front: 'a' });
    expect(r.problems.join()).toContain('label "same v1" belongs to more than one agent');
  });
  it('a front agent the network does not have', () => {
    expect(refused({ front: 'nobody' }).problems.join()).toContain('the front agent "nobody" has no usable prompt label');
  });
  it('a manifest with two networks (the format holds one)', () => {
    const manifest = JSON.stringify({ networks: [{ name: 'a', front_man: 'x' }, { name: 'b', front_man: 'y' }] });
    expect(refused({ manifest }).problems.join()).toContain('2 networks');
  });
  it('a built network that is missing (the agents are not known)', () => {
    expect(refused({ builtText: null }).problems.join()).toContain('net.network.json is missing');
  });
  it('a malformed header line does not become a label', () => {
    const bad = hocon(AGENTS).replace('# prompt: concierge v3 (2026-12-22)', '# prompt: Concierge v3 (2026-12-22)');
    expect(refused({ hoconText: bad }).problems.join()).toContain('agent "front_desk" has no "# prompt:');
  });
  it('every label that does get in has the closed shape of a name and a version', () => {
    for (const label of Object.values(promptVersions(site().dir).file.prompts)) expect(label).toMatch(LABEL);
    for (const text of ['a sentence about the guest v1', 'concierge v3; drop', 'concierge', 'Concierge v3', '']) expect(LABEL.test(text), text).toBe(false);
  });
});

describe('the stale check (npm run prompts:lint)', () => {
  it('a missing file is reported with the command that makes it', () => {
    const { dir } = site();
    expect(staleProblems(dir).join()).toContain('prompt-versions.json is missing; generate it with npm run prompts:versions -- --write');
  });
  it('a freshly written file is current', () => {
    const { dir } = site();
    expect(writeVersions(dir)).toEqual({ label: 'concierge v3', problems: [] });
    expect(JSON.parse(readFileSync(join(dir, VERSIONS_FILE), 'utf8'))).toEqual(expected);
    expect(staleProblems(dir)).toEqual([]);
  });
  it('a header bump without a regenerated file is stale, and names the label', () => {
    const { dir } = site();
    writeVersions(dir);
    writeFileSync(join(dir, 'net.hocon'), hocon([['front_desk', 'concierge', 4], AGENTS[1]]));
    const [problem] = staleProblems(dir);
    expect(problem).toContain('is stale');
    expect(problem).toContain('front is "concierge v3", the headers say "concierge v4"');
    expect(problem).toContain('front_desk is "concierge v3", the headers say "concierge v4"');
  });
  it('an agent added or removed is stale too', () => {
    const { dir } = site();
    writeVersions(dir);
    writeFileSync(join(dir, VERSIONS_FILE), render({ ...expected, prompts: { ...expected.prompts, ghost: 'ghost v1' } }));
    expect(staleProblems(dir).join()).toContain('ghost is "ghost v1", the headers say nothing (not an agent)');
    writeFileSync(join(dir, VERSIONS_FILE), render({ ...expected, prompts: { front_desk: 'concierge v3' } }));
    expect(staleProblems(dir).join()).toContain('rates_desk is missing');
  });
  it('a hand edit that only changes the layout is caught, and so is a file that is not JSON', () => {
    const { dir } = site();
    writeVersions(dir);
    writeFileSync(join(dir, VERSIONS_FILE), JSON.stringify(expected));
    expect(staleProblems(dir).join()).toContain('the text differs from what is generated');
    writeFileSync(join(dir, VERSIONS_FILE), '{ nope');
    expect(staleProblems(dir).join()).toContain('is not JSON');
  });
  it('a file with CRLF line endings but the same content is current (a Windows checkout)', () => {
    const { dir } = site();
    writeFileSync(join(dir, VERSIONS_FILE), render(expected).replaceAll('\n', '\r\n'));
    expect(staleProblems(dir)).toEqual([]);
  });
  it('a file for a site that has no prompt headers is reported, and no file is fine', () => {
    const { dir } = site({ hoconText: null });
    expect(staleProblems(dir)).toEqual([]);
    writeFileSync(join(dir, VERSIONS_FILE), render(expected));
    expect(staleProblems(dir).join()).toContain('exists but the site has no prompt headers');
  });
  it('staleAll walks every site of a sites folder', () => {
    const { sites } = site();
    expect(staleAll(sites).join()).toContain('sites/hotel/prompt-versions.json is missing');
  });
});

describe('the command', { timeout: 60_000 }, () => {
  const run = (sites, ...args) => {
    const r = spawnSync(process.execPath, [join(root, 'tools', 'prompt-versions.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, SHAPESHIFT_SITES_DIR: sites } });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  it('check fails on a missing file, --write makes it, and check then passes', () => {
    const { sites } = site();
    const missing = run(sites);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain('FAIL sites/hotel/prompt-versions.json is missing');
    expect(run(sites, '--write')).toMatchObject({ code: 0 });
    expect(run(sites)).toMatchObject({ code: 0 });
  });
  it('--write refuses a site whose agent has no header and writes nothing', () => {
    const { sites, dir } = site({ hoconText: hocon([AGENTS[0]]) });
    const r = run(sites, '--write');
    expect(r.code).toBe(1);
    expect(readdirSync(dir)).not.toContain(VERSIONS_FILE);
  });
});

describe('wiring', () => {
  const read = (rel) => readFileSync(join(root, rel), 'utf8');
  it('sites:build writes the files, prompts:lint checks them, and npm has a script for each', () => {
    expect(read('tools/sites-build.mjs')).toMatch(/import \{[^}]*writeVersions[^}]*\} from '\.\/lib\/prompt-versions\.mjs'/);
    expect(read('tools/sites-build.mjs')).toContain('writeVersions(dir)');
    expect(read('tests/evals/prompts.mjs')).toContain('staleAll(');
    const scripts = JSON.parse(read('package.json')).scripts;
    expect(scripts['prompts:versions']).toBe('node tools/prompt-versions.mjs');
    expect(scripts['prompts:lint']).toBe('node tests/evals/prompts.mjs lint');
  });
});

describe('the real sites', () => {
  const sitesDir = join(root, 'sites');
  const names = ['hotel', 'steward', 'taxi'];
  it('every committed prompt-versions.json equals what the headers generate (the stale check on the real tree)', () => {
    expect(staleAll(sitesDir)).toEqual([]);
  });
  it('each of the three sites has one: the manifest front agent label first, every agent labelled, every label closed-shape and unique', () => {
    for (const name of names) {
      const file = JSON.parse(readFileSync(join(sitesDir, name, VERSIONS_FILE), 'utf8'));
      const manifest = JSON.parse(readFileSync(join(sitesDir, name, 'agent-manifest.json'), 'utf8'));
      const built = JSON.parse(readFileSync(join(sitesDir, name, `${manifest.networks[0].name}.network.json`), 'utf8'));
      const agents = built.tools.filter((t) => typeof t.instructions === 'string').map((t) => t.name).sort();
      expect(file.v, name).toBe(1);
      expect(file.network, name).toBe(manifest.networks[0].name);
      expect(Object.keys(file.prompts), name).toEqual(agents);
      expect(file.front, name).toBe(file.prompts[manifest.networks[0].front_man]);
      const labels = Object.values(file.prompts);
      for (const label of labels) expect(label, name).toMatch(LABEL);
      expect(new Set(labels).size, name).toBe(labels.length);
    }
  });
});
