// SS_ALIAS_MAP validation by hand (no Ajv: the proxy has zero dependencies, R8).
// Mirrors docs/api-contracts.md §10L; docs/env.template.md §8A names an Ajv file
// (packages/proxy/src/alias.schema.json) that this package cannot use.
import { ALIAS_NAMES, MAX_TOKENS_RANGE, REAL_PROVIDERS } from './config';
import type { AliasEntry, RealProviderId } from './types';

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const provider = (v: unknown): RealProviderId | null =>
  REAL_PROVIDERS.find((p) => p === v) ?? null;

function entry(raw: unknown): AliasEntry | null {
  if (!isObj(raw)) return null;
  const p = provider(raw['provider']);
  const { model, max_tokens: mt, temperature: t, response_format: rf, fallback: fb } = raw;
  if (!p || typeof model !== 'string' || model === '') return null;
  if (!Number.isInteger(mt) || (mt as number) < MAX_TOKENS_RANGE[0] || (mt as number) > MAX_TOKENS_RANGE[1]) return null;
  if (typeof t !== 'number' || t < 0 || t > 1) return null;
  const out: AliasEntry = { provider: p, model, maxTokens: mt as number, temperature: t };
  if (rf !== undefined) {
    if (!isObj(rf)) return null;
    out.responseFormat = rf;
  }
  if (fb !== undefined) {
    const fp = isObj(fb) ? provider(fb['provider']) : null;
    const fm = isObj(fb) ? fb['model'] : null;
    if (!fp || typeof fm !== 'string' || fm === '') return null;
    out.fallback = { provider: fp, model: fm };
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
