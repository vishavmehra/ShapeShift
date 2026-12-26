// Prompt lint (docs/prompts.md 1.2, 9D, 10C; T-639, T-645, T-656). The prompts live in the site HOCON files (HOCON has no
// includes, so the file is the source of truth) and are compiled into the built network by the pinned skill. This reads both:
//   - the header comment above each agent object (the build drops comments, so it cannot be sent to a model):
//         # prompt: concierge v3 (2026-12-22)
//         # owner: Vishav Mehra
//         # eval: concierge set (npm run eval:concierge)
//         # variables: {site_name}, {grounding_rules}
//   - the built network: the instructions, and the commondefs replacement strings the {placeholders} stand for.
// Rules: every agent has a complete header; the declared variables are exactly the placeholders the instructions use; every
// placeholder names a replacement string; no `{{...}}` anywhere (that syntax is for code-filled templates, none of which
// exists in a site prompt); no derived-constraint or profile vocabulary reaches a prompt. Node only, pure but for file reads.
import { readFileSync } from 'node:fs';
import { siteDir } from './facts.mjs';

export const PROMPT_SITES = [
  { site: 'hotel', hocon: 'seabreeze_hotel.hocon', network: 'seabreeze_hotel.network.json' },
  { site: 'steward', hocon: 'steward.hocon', network: 'steward.network.json' },
  { site: 'taxi', hocon: 'harbour_taxis.hocon', network: 'harbour_taxis.network.json' },
];

// Names from the Derived type (packages/core/src/types/derived.ts) and the profile vocabulary: none may reach a prompt.
export const FORBIDDEN_IN_PROMPTS = /targetPx|textScale|fittsA|fittsB|errorRate|chunkLimit|classId|\bfitts\b|\btremor\b|needs profile|\bvault\b|\bderived\b/i;

const PROMPT_LINE = /^# prompt: ([a-z][a-z0-9-]*) v(\d+) \((\d{4})-(\d{2})-(\d{2})\)\s*$/;
const FIELD = /^# (owner|eval|variables):\s*(.*?)\s*$/;
const NAME_LINE = /^\s*"name":\s*"([^"]+)",?\s*$/;
const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;

const unique = (list) => [...new Set(list)];
export const placeholdersOf = (text) => unique([...text.matchAll(PLACEHOLDER)].map((m) => m[1]));

/** Header blocks above agent objects, by agent name: { prompt: {name, version, date}|null, owner, eval, variables: string[]|null }. */
export function readHeaders(hoconText) {
  const lines = hoconText.split(/\r?\n/);
  const headers = new Map();
  lines.forEach((line, i) => {
    const m = NAME_LINE.exec(line);
    if (!m || lines[i - 1]?.trim() !== '{') return;
    const block = [];
    for (let j = i - 2; j >= 0 && /^\s*#/.test(lines[j]); j -= 1) block.unshift(lines[j].trim());
    if (block.length === 0) return; // no comment block above the object: no header
    const header = { prompt: null, owner: null, eval: null, variables: null, line: i + 1 };
    for (const text of block) {
      const p = PROMPT_LINE.exec(text);
      if (p) header.prompt = { name: p[1], version: Number(p[2]), date: `${p[3]}-${p[4]}-${p[5]}` };
      const f = FIELD.exec(text);
      if (f && f[1] === 'variables') header.variables = f[2] === 'none' ? [] : placeholdersOf(f[2]);
      else if (f) header[f[1]] = f[2];
    }
    headers.set(m[1], header);
  });
  return headers;
}

/** The built network's agents with their raw instructions, and the replacement strings. */
export function readBuilt(site, networkFile) {
  const config = JSON.parse(readFileSync(`${siteDir(site)}${networkFile}`, 'utf8'));
  const agents = (config.tools ?? []).filter((t) => typeof t.instructions === 'string').map((t) => ({ name: t.name, raw: t.instructions }));
  return { agents, strings: config.commondefs?.replacement_strings ?? {} };
}

/** @returns {{ site: string, agent: string, rule: string, message: string }[]} empty when the prompts are clean. */
export function lintSite({ site, hocon, network }, { hoconText, built } = {}) {
  const text = hoconText ?? readFileSync(`${siteDir(site)}${hocon}`, 'utf8');
  const { agents, strings } = built ?? readBuilt(site, network);
  const headers = readHeaders(text);
  const problems = [];
  const add = (agent, rule, message) => problems.push({ site, agent, rule, message });

  if (/\{\{[^}]*\}\}/.test(text)) add('(file)', 'double-braces', `${hocon} holds a {{...}} template variable; prompts.md 9D allows none in a site prompt`);
  for (const [key, value] of Object.entries(strings)) {
    if (/\{\{|\}\}/.test(value)) add('(commondefs)', 'double-braces', `replacement string "${key}" holds {{...}}`);
    if (FORBIDDEN_IN_PROMPTS.test(value)) add('(commondefs)', 'vocabulary', `replacement string "${key}" holds profile or derived-constraint vocabulary`);
  }

  for (const { name, raw } of agents) {
    const h = headers.get(name);
    if (!h) { add(name, 'header-missing', `no "# prompt:" header block above the "${name}" object in ${hocon}`); continue; }
    if (!h.prompt) add(name, 'header-prompt', 'missing or malformed "# prompt: <name> v<N> (<YYYY-MM-DD>)" line');
    else if (Number.isNaN(Date.parse(h.prompt.date))) add(name, 'header-prompt', `"${h.prompt.date}" is not a date`);
    if (!h.owner) add(name, 'header-owner', 'missing "# owner:" line');
    if (!h.eval) add(name, 'header-eval', 'missing "# eval:" line');
    if (h.variables === null) add(name, 'header-variables', 'missing "# variables:" line (write "none" if there are none)');

    const used = placeholdersOf(raw);
    for (const key of used) if (!Object.hasOwn(strings, key)) add(name, 'unknown-placeholder', `{${key}} is not a commondefs replacement string`);
    if (h.variables) {
      const missing = used.filter((k) => !h.variables.includes(k));
      const extra = h.variables.filter((k) => !used.includes(k));
      if (missing.length || extra.length) add(name, 'variables-mismatch', `declared ${JSON.stringify(h.variables)}, used ${JSON.stringify(used)}`);
    }
    if (/\{\{|\}\}/.test(raw)) add(name, 'double-braces', 'instructions hold {{...}}');
    if (FORBIDDEN_IN_PROMPTS.test(raw)) add(name, 'vocabulary', `instructions hold profile or derived-constraint vocabulary: ${FORBIDDEN_IN_PROMPTS.exec(raw)[0]}`);
  }
  for (const name of headers.keys()) if (!agents.some((a) => a.name === name)) add(name, 'header-orphan', 'a header block above an object that is not an agent in the built network');
  return problems;
}

export const lintAll = () => PROMPT_SITES.flatMap((s) => lintSite(s));

/** One row per agent: own text (what we wrote), the prompt the model gets once the shared rules are expanded, approximate tokens. */
export function budgetRows(budgets, { charsPerToken = budgets.charsPerToken ?? 4 } = {}) {
  const rows = [];
  for (const s of PROMPT_SITES) {
    const { agents, strings } = readBuilt(s.site, s.network);
    for (const { name, raw } of agents) {
      const expanded = raw.replace(PLACEHOLDER, (w, k) => (Object.hasOwn(strings, k) ? strings[k] : w)).trim();
      const limits = budgets.agents[`${s.site}/${name}`] ?? {};
      rows.push({
        key: `${s.site}/${name}`,
        ownChars: raw.trim().length,
        expandedChars: expanded.length,
        ownTokens: Math.ceil(raw.trim().length / charsPerToken),
        expandedTokens: Math.ceil(expanded.length / charsPerToken),
        docTokens: limits.docTokens ?? null,
        ceilingExpandedChars: limits.ceilingExpandedChars ?? null,
      });
    }
  }
  return rows;
}
