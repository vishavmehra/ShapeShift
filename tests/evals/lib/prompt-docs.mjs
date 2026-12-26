// T-648: the prompt text in docs/prompts.md is the prompt in the HOCON, not a second copy that drifts. The site HOCON files are the source of
// truth (HOCON has no includes); the built network.json is generated from them by the pinned build, and `npm run conformance` proves the two agree.
// This reads the built prompts and the "# prompt:" headers and gives each as a block, then compares a Markdown document with those blocks:
//   an agent block   "# prompt: <name> vN (date)" then the agent's own text with its {placeholders}
//   a shared block   "# shared: <key> (<sites>)" then the replacement string the placeholders stand for
// The document keeps each block in a ```text fence. docs/ never reaches GitHub, so the CLI (prompts.mjs docs-check) is a local check, not part of CI.
import { readFileSync } from 'node:fs';
import { siteDir } from './facts.mjs';
import { PROMPT_SITES, placeholdersOf, readBuilt, readHeaders } from './prompt-lint.mjs';

const norm = (text) => text.replace(/\r\n/g, '\n').trim();
const FENCE = /```text\r?\n([\s\S]*?)```/g;

/** @returns {{ key: string, text: string }[]} one per agent, then one per shared string; `key` is what a document block is found by. */
export function promptBlocks() {
  const agents = [];
  const shared = new Map();
  for (const { site, hocon, network } of PROMPT_SITES) {
    const headers = readHeaders(readFileSync(`${siteDir(site)}${hocon}`, 'utf8'));
    const built = readBuilt(site, network);
    const used = new Set();
    for (const { name, raw } of built.agents) {
      const p = headers.get(name)?.prompt;
      if (!p) continue; // a missing header is the lint's finding, not this one
      agents.push({ key: `# prompt: ${p.name}`, text: `# prompt: ${p.name} v${p.version} (${p.date})\n${norm(raw)}` });
      for (const k of placeholdersOf(raw)) used.add(k);
    }
    for (const k of used) {
      const id = `${k}\u0000${built.strings[k]}`;
      shared.set(id, { key: k, text: norm(built.strings[k]), sites: [...(shared.get(id)?.sites ?? []), site] });
    }
  }
  const strings = [...shared.values()].map(({ key, text, sites }) => ({ key: `# shared: ${key} (${sites.join(', ')})`, text: `# shared: ${key} (${sites.join(', ')})\n${text}` }));
  return [...agents, ...strings];
}

/** The blocks as the Markdown a document holds, for pasting. */
export const blocksAsMarkdown = (blocks = promptBlocks()) => blocks.map((b) => `\`\`\`text\n${b.text}\n\`\`\``).join('\n\n');

const keyOfDocBlock = (body) => {
  const first = body.split('\n', 1)[0];
  const agent = /^# prompt: ([a-z][a-z0-9-]*) v\d+/.exec(first);
  if (agent) return `# prompt: ${agent[1]}`;
  return first.startsWith('# shared: ') ? first : null;
};

/** @returns {string[]} what differs; empty when the document holds every block exactly. */
export function compareDocs(markdown, blocks = promptBlocks()) {
  const found = new Map();
  for (const [, body] of markdown.matchAll(FENCE)) {
    const text = norm(body);
    const key = keyOfDocBlock(text);
    if (key !== null && !found.has(key)) found.set(key, text);
  }
  const problems = [];
  for (const { key, text } of blocks) {
    const doc = found.get(key);
    if (doc === undefined) problems.push(`${key}: no \`\`\`text block for it`);
    else if (doc !== text) {
      const [a, b] = [doc.split('\n'), text.split('\n')];
      const at = a.findIndex((line, i) => line !== b[i]);
      const line = at === -1 ? Math.min(a.length, b.length) : at;
      problems.push(`${key}: differs from the HOCON at its line ${line + 1}: document "${(a[line] ?? '(ends)').slice(0, 70)}", HOCON "${(b[line] ?? '(ends)').slice(0, 70)}"`);
    }
  }
  return problems;
}
