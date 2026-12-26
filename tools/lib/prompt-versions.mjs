// sites/<site>/prompt-versions.json: the prompt label registry of the ss.turn span (docs/prompts.md 1.2, 10C; gap T-645; scratchpad/integration/b3b/register.txt 2c).
//   { "v": 1, "network": "seabreeze_hotel", "front": "concierge v3", "prompts": { "rates_desk": "concierge-rates-desk v1", "seabreeze_assistant": "concierge v3" } }
// It is GENERATED, never written by hand: the label of each agent is its "# prompt: <name> v<N> (<date>)" header in the site's HOCON file (the file the
// build compiles into the network; the header is a comment, so it never reaches a model), and `front` is the label of the manifest's front_man. The page glue
// fetches the file from its own origin and hands the label to the engine (core cannot fetch: S1); the engine puts it on the ss.turn span only if the
// closed span registry holds it. A label is a prompt name and a version, never prompt text, a profile or a model reply (R6).
// Written by tools/sites-build.mjs (and `npm run prompts:versions -- --write`); a header bump without a regenerated file fails `npm run prompts:lint` and the CI
// step that proves the generated site files are committed. Node only, no model, no network.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readHeaders } from '../../tests/evals/lib/prompt-lint.mjs';
import { listSites } from './sites.mjs';

export const VERSIONS_FILE = 'prompt-versions.json';
export const VERSIONS_FORMAT = 1;
/** What a span may carry for a prompt: a lower-case name and a version, nothing a sentence could hide in (the closed registry holds exactly these). */
export const LABEL = /^[a-z][a-z0-9-]* v\d+$/;
const NETWORK_SUFFIX = '.network.json';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
/** The registry text: two-space JSON, one trailing newline, LF. */
export const render = (file) => `${JSON.stringify(file, null, 2)}\n`;

/**
 * What the file for the site folder `dir` must hold, from its manifest, its HOCON headers and its built network.
 * @returns {{ file: object | null, problems: string[] }} `file` is null when there is nothing to label (no manifest network or no HOCON); problems name the site folder and the agent only.
 */
export function promptVersions(dir) {
  const site = basename(dir);
  const problems = [];
  const fail = (text) => problems.push(`sites/${site}: ${text}`);
  const manifestPath = join(dir, 'agent-manifest.json');
  if (!existsSync(manifestPath)) return { file: null, problems };
  const networks = readJson(manifestPath).networks ?? [];
  if (networks.length === 0) return { file: null, problems };
  if (networks.length > 1) {
    fail(`the manifest has ${networks.length} networks; ${VERSIONS_FILE} (v${VERSIONS_FORMAT}) holds one, so a second network needs a new format version`);
    return { file: null, problems };
  }
  const { name: network, front_man: front, hocon: built } = networks[0];
  const base = typeof built === 'string' && basename(built).endsWith(NETWORK_SUFFIX) ? basename(built).slice(0, -NETWORK_SUFFIX.length) : network;
  const hoconPath = join(dir, `${base}.hocon`);
  if (!existsSync(hoconPath)) return { file: null, problems };
  const networkPath = join(dir, `${base}${NETWORK_SUFFIX}`);
  if (!existsSync(networkPath)) {
    fail(`${base}${NETWORK_SUFFIX} is missing, so the agents are not known (run npm run sites:build)`);
    return { file: null, problems };
  }
  const agents = (readJson(networkPath).tools ?? []).filter((t) => typeof t.instructions === 'string').map((t) => t.name);
  const headers = readHeaders(readFileSync(hoconPath, 'utf8'));
  const prompts = {};
  for (const agent of [...agents].sort()) {
    const prompt = headers.get(agent)?.prompt;
    if (!prompt) {
      fail(`agent "${agent}" has no "# prompt: <name> v<N> (<YYYY-MM-DD>)" header in ${base}.hocon`);
      continue;
    }
    const label = `${prompt.name} v${prompt.version}`;
    if (!LABEL.test(label)) fail(`agent "${agent}": label "${label}" is not <lower-case-name> v<N>`);
    else prompts[agent] = label;
  }
  const labels = Object.values(prompts);
  for (const label of new Set(labels.filter((l, i) => labels.indexOf(l) !== i))) fail(`label "${label}" belongs to more than one agent; a span could not tell them apart`);
  if (typeof front !== 'string' || !Object.hasOwn(prompts, front)) fail(`the front agent "${String(front)}" has no usable prompt label`);
  if (problems.length > 0) return { file: null, problems };
  return { file: { v: VERSIONS_FORMAT, network, front: prompts[front], prompts }, problems };
}

/** Writes `sites/<site>/prompt-versions.json` when the site has prompt headers. @returns {{ label: string | null, problems: string[] }} */
export function writeVersions(dir) {
  const { file, problems } = promptVersions(dir);
  if (file === null) return { label: null, problems };
  writeFileSync(join(dir, VERSIONS_FILE), render(file));
  return { label: file.front, problems };
}

/** staleProblems over every site folder of `sitesDir` (a folder with an agent-manifest.json). */
export const staleAll = (sitesDir) => listSites(sitesDir).flatMap((site) => staleProblems(join(sitesDir, site)));

/** Problems when the committed file is not what the headers generate; an empty list when it is current (or there is nothing to label and no file). */
export function staleProblems(dir) {
  const site = `sites/${basename(dir)}`;
  const path = join(dir, VERSIONS_FILE);
  const { file, problems } = promptVersions(dir);
  if (problems.length > 0) return problems;
  const there = existsSync(path);
  if (file === null) return there ? [`${site}/${VERSIONS_FILE} exists but the site has no prompt headers to generate it from; remove it`] : [];
  const regenerate = 'npm run prompts:versions -- --write (or npm run sites:build)';
  if (!there) return [`${site}/${VERSIONS_FILE} is missing; generate it with ${regenerate}`];
  const text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  if (text === render(file)) return [];
  let committed;
  try {
    committed = JSON.parse(text);
  } catch {
    return [`${site}/${VERSIONS_FILE} is not JSON; generate it with ${regenerate}`];
  }
  const out = [];
  if (committed.front !== file.front) out.push(`front is "${String(committed.front)}", the headers say "${file.front}"`);
  for (const agent of new Set([...Object.keys(committed.prompts ?? {}), ...Object.keys(file.prompts)])) {
    const a = committed.prompts?.[agent];
    if (a !== file.prompts[agent]) out.push(`${agent} is ${a === undefined ? 'missing' : `"${String(a)}"`}, the headers say ${file.prompts[agent] === undefined ? 'nothing (not an agent)' : `"${file.prompts[agent]}"`}`);
  }
  if (out.length === 0) out.push('the text differs from what is generated (edited by hand, or another format version)');
  return [`${site}/${VERSIONS_FILE} is stale: ${out.join('; ')}. Regenerate with ${regenerate}`];
}
