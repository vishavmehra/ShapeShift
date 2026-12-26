// Reads a site's BUILT network (sites/<site>/<name>.network.json, generated from the HOCON by the pinned build,
// never hand-edited) and gives each agent the system prompt the runtime would send: the instructions with the
// commondefs replacement strings expanded once, the way runtime/kernel.js filterConfig does.
// VERIFY IN RUNTIME: the runtime appends a presentation-context note to some agents' instructions
// (runner.js agentPresentationContext) and to the front agent a website-tools note. This eval does not
// reproduce those two notes, so it measures the prompts we wrote, not every byte the runtime adds.
import { readFileSync } from 'node:fs';
import { siteDir } from './facts.mjs';

/** Replace {key} with the commondefs string of that name, once (a replacement is never expanded again). */
export function expand(text, strings) {
  return text.replace(/\{([A-Za-z0-9_]+)\}/g, (whole, key) => (Object.hasOwn(strings, key) ? strings[key] : whole));
}

/** A tool reference in an agent's list: a plain name, or a partner network's URL (the tool is named by its last segment). */
export function toolName(ref) {
  if (/^https?:\/\//.test(ref)) return new URL(ref).pathname.split('/').filter(Boolean).pop() ?? ref;
  return ref;
}

/**
 * @param {string} site  folder under sites/
 * @param {string} file  the network file, for example "seabreeze_hotel.network.json"
 * @returns {{ agents: Record<string, { instructions: string, tools: string[], tool: object }>, strings: Record<string, string>, maxSteps: number }}
 */
export function loadNetwork(site, file) {
  const config = JSON.parse(readFileSync(`${siteDir(site)}${file}`, 'utf8'));
  const strings = config.commondefs?.replacement_strings ?? {};
  const agents = {};
  for (const entry of config.tools ?? []) {
    if (typeof entry.instructions !== 'string') continue; // toolbox entries carry no instructions
    agents[entry.name] = {
      instructions: expand(entry.instructions, strings).trim(),
      tools: (entry.tools ?? []).map(toolName),
      tool: entry.function ?? { description: entry.name, parameters: { type: 'object', properties: {} } },
    };
  }
  return { agents, strings, maxSteps: Number.isInteger(config.max_steps) ? config.max_steps : 12 };
}
