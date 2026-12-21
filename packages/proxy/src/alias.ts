// SS_ALIAS_MAP validation by hand (no Ajv: the proxy has zero dependencies, R8).
// Mirrors docs/api-contracts.md §10L; docs/env.template.md §8A names an Ajv file
// (packages/proxy/src/alias.schema.json) that this package cannot use.
import { ALIAS_NAMES, ANTHROPIC_DEFAULT_MODEL, MAX_FALLBACKS, MAX_TOKENS_RANGE, REAL_PROVIDERS } from './config';
import type { AliasEntry, AliasLink, RealProviderId } from './types';

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const provider = (v: unknown): RealProviderId | null =>
  REAL_PROVIDERS.find((p) => p === v) ?? null;

// provider + model. Only anthropic may leave the model out (D-101); every other provider names its model.
function link(raw: unknown): AliasLink | null {
  if (!isObj(raw)) return null;
  const p = provider(raw['provider']);
  if (!p) return null;
  const m = raw['model'];
  if (m === undefined && p === 'anthropic') return { provider: p, model: ANTHROPIC_DEFAULT_MODEL };
  return typeof m === 'string' && m !== '' ? { provider: p, model: m } : null;
}

function entry(raw: unknown): AliasEntry | null {
  const main = link(raw);
  if (!main || !isObj(raw)) return null;
  const { max_tokens: mt, temperature: t, response_format: rf, fallback: fb } = raw;
  if (!Number.isInteger(mt) || (mt as number) < MAX_TOKENS_RANGE[0] || (mt as number) > MAX_TOKENS_RANGE[1]) return null;
  if (typeof t !== 'number' || t < 0 || t > 1) return null;
  const out: AliasEntry = { ...main, maxTokens: mt as number, temperature: t };
  if (rf !== undefined) {
    if (!isObj(rf)) return null;
    out.responseFormat = rf;
  }
  if (fb !== undefined) {
    // One object (the first form) or an ordered list of at most MAX_FALLBACKS (D-101).
    const list = Array.isArray(fb) ? fb : [fb];
    if (list.length > MAX_FALLBACKS) return null;
    const links = list.map(link);
    if (links.some((l) => l === null)) return null;
    if (links.length > 0) out.fallbacks = links as AliasLink[];
  }
  return out;
}

// null = invalid (caller reports the variable NAME only, never the value).
export function parseAliasMap(raw: string): Map<string, AliasEntry> | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(json)) return null;
  const map = new Map<string, AliasEntry>();
  for (const [name, value] of Object.entries(json)) {
    if (!ALIAS_NAMES.some((a) => a === name)) return null; // propertyNames enum
    const e = entry(value);
    if (!e) return null;
    map.set(name, e);
  }
  return map.size > 0 ? map : null;
}
