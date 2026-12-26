// parseConfig: validates every variable once per request (docs/env.template.md §6.1).
// Failures name the variable, never its value.
import { parseAliasMap } from './alias';
import { CAP_CEILING, DEFAULTS, ENV_NAMES, ENV_VALUES, MOCK_ALIAS_MAP, PROPOSED, RANGES, SERVED_ALIASES, TEST_SESSION_CAP } from './config';
import type { EnvName } from './config';
import { CANNED_MAX_BYTES } from './providers/mock-canned';
import type { Env } from './env';
import type { AliasEntry, Limits } from './types';

export type { EnvName };

export interface Secrets {
  cfAiToken?: string;
  cfAccountId?: string;
  nebius?: string;
  nvidia?: string;
  anthropic?: string;
}

export interface Config {
  env: EnvName;
  sidSecret: string;
  ipSalt: string;
  origins: ReadonlySet<string>;
  aliases: ReadonlyMap<string, AliasEntry>;
  mock: boolean;
  mockCanned: string | null; // local mock only: the contents of mocks/ss-concierge.json (providers/mock-canned.ts)
  queueMs: number;
  maxBodyBytes: number;
  firstByteMs: number;
  totalFirstByteMs: number;
  relaySecret: string | null; // D-141: null = forwarding off
  sidTtlS: number;
  limits: Limits;
  secrets: Secrets;
}

export type ParseResult =
  | { ok: true; cfg: Config }
  | { ok: false; missing: string[]; env: EnvName | null };

const MIN_SID_SECRET = 32; // env.template.md §4.1: 32 random bytes, base64
const MIN_IP_SALT = 16; // 16 random bytes
const MIN_RELAY_SECRET = 32; // D-141: 32 random bytes, like the session secret

// Values shipped in .dev.vars.example (docs/env.template.md §3.1). Fine on a laptop, never in a deployment.
const PLACEHOLDER = /^(generate-|replace-me|0{16,}$)/i;

// http: origins exist only for localhost dev; a deployed proxy accepts https: only (review 13, #7).
function origins(raw: string | undefined, allowHttp: boolean): Set<string> | null {
  const out = new Set<string>();
  for (const part of (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    try {
      const u = new URL(part);
      if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) return null;
      out.add(u.origin);
    } catch {
      return null;
    }
  }
  return out.size > 0 ? out : null;
}

export function parseConfig(env: Env): ParseResult {
  const bad: string[] = [];
  const envName = ENV_NAMES.find((e) => e === env.SS_ENV) ?? null;
  if (!envName) bad.push('SS_ENV');
  const local = envName === 'local';

  // Integer variable: default when unset, else digits only and inside the doc range
  // (floor relaxed to 1 in local, env.template.md §10C).
  const int = (name: keyof Env & string, def: number, range?: readonly [number, number]): number => {
    const raw = env[name];
    if (raw === undefined || raw === '') return def;
    const n = /^\d+$/.test(raw as string) ? Number(raw) : NaN;
    const lo = range ? (local ? 1 : range[0]) : 1;
    if (!(n >= lo) || (range && n > range[1])) {
      bad.push(name);
      return def;
    }
    return n;
  };

  const mockRaw = env.SS_MOCK_PROVIDER;
  const mock = mockRaw === 'true';
  if (mockRaw !== undefined && mockRaw !== '' && mockRaw !== 'true' && mockRaw !== 'false') bad.push('SS_MOCK_PROVIDER');
  if (mock && !local) bad.push('SS_MOCK_PROVIDER'); // never serve mocks as real outside local (env §10A)
  // Canned mock answers: only with the mock, only in local, and small enough to be one binding (full checks run on first use).
  const cannedRaw = env.SS_MOCK_CANNED ?? '';
  if (cannedRaw !== '' && (!mock || !local || cannedRaw.length > CANNED_MAX_BYTES)) bad.push('SS_MOCK_CANNED');
  const mockCanned = cannedRaw !== '' && mock && local && cannedRaw.length <= CANNED_MAX_BYTES ? cannedRaw : null;

  const sidSecret = env.SS_SID_SECRET ?? '';
  const ipSalt = env.SS_IP_SALT ?? '';
  if (sidSecret.length < MIN_SID_SECRET) bad.push('SS_SID_SECRET');
  if (ipSalt.length < MIN_IP_SALT) bad.push('SS_IP_SALT');
  if (sidSecret !== '' && sidSecret === ipSalt) bad.push('SS_SID_SECRET', 'SS_IP_SALT'); // one leak must not open both
  // D-141: optional. Unset or empty keeps the forwarding feature off. When set it is a secret of its own, never a reused one.
  const relayRaw = env.SS_RELAY_SECRET ?? '';
  const relayBad = relayRaw !== '' && (relayRaw.length < MIN_RELAY_SECRET || relayRaw === sidSecret || relayRaw === ipSalt || (!local && PLACEHOLDER.test(relayRaw)));
  if (relayBad) bad.push('SS_RELAY_SECRET');
  const relaySecret = relayRaw !== '' && !relayBad ? relayRaw : null;
  if (!local) {
    // A copied example file must not become a production key.
    if (PLACEHOLDER.test(sidSecret)) bad.push('SS_SID_SECRET');
    if (PLACEHOLDER.test(ipSalt)) bad.push('SS_IP_SALT');
    for (const k of ['CF_ACCOUNT_ID', 'CF_AI_TOKEN', 'NEBIUS_API_KEY', 'NVIDIA_API_KEY', 'ANTHROPIC_API_KEY'] as const) {
      if (PLACEHOLDER.test(env[k] ?? '')) bad.push(k);
    }
  }

  const siteOrigins = origins(env.SS_SITE_ORIGINS, local);
  if (!siteOrigins) bad.push('SS_SITE_ORIGINS');

  let aliases: ReadonlyMap<string, AliasEntry> | null = null;
  if (env.SS_ALIAS_MAP) {
    aliases = parseAliasMap(env.SS_ALIAS_MAP);
    if (!aliases) bad.push('SS_ALIAS_MAP');
  } else if (mock) {
    aliases = MOCK_ALIAS_MAP;
  } else {
    bad.push('SS_ALIAS_MAP');
  }
  if (aliases) {
    // D-43: only ss-concierge is served to browsers. Other names may sit in the map but are refused with 400.
    const served = new Map([...aliases].filter(([k]) => SERVED_ALIASES.some((a) => a === k)));
    if (served.size === 0) bad.push('SS_ALIAS_MAP');
    aliases = served;
  }
  // SS_MAX_TOKENS_CONCIERGE (§7, 400 to 800): when set it replaces the alias map's max_tokens for ss-concierge, so the output cap
  // can be tightened without editing the alias JSON. Unset leaves the alias value (600 in every shipped map).
  const conciergeCap = int('SS_MAX_TOKENS_CONCIERGE', 0, RANGES.conciergeMaxTokens);
  const concierge = aliases?.get('ss-concierge');
  if (aliases && concierge && conciergeCap > 0) aliases = new Map(aliases).set('ss-concierge', { ...concierge, maxTokens: conciergeCap });

  const cap = Math.min(int('SS_GLOBAL_DAILY_CAP', envName ? ENV_VALUES[envName].globalDailyCap : ENV_VALUES.production.globalDailyCap), CAP_CEILING);
  const limits: Limits = {
    perMin: int('SS_PER_VISITOR_MIN', DEFAULTS.perVisitorMin, RANGES.perVisitorMin),
    perDay: int('SS_PER_VISITOR_DAY', DEFAULTS.perVisitorDay, RANGES.perVisitorDay),
    ipMult: int('SS_PER_IP_MULT', PROPOSED.ipMult, [1, 20]),
    // CT-19: the default comes from SS_ENV (ENV_VALUES). A larger value than CAP_CEILING is clamped, not refused.
    cap,
    testCap: Math.min(cap, TEST_SESSION_CAP),
    rpm: int('SS_PROVIDER_RPM', PROPOSED.providerRpm, [1, 600]),
    breakerMs: int('SS_BREAKER_MS', DEFAULTS.breakerMs, RANGES.breakerMs),
    breakerFails: int('SS_BREAKER_FAILS', DEFAULTS.breakerFails, RANGES.breakerFails),
  };
  const queueMs = int('SS_QUEUE_MS', DEFAULTS.queueMs, RANGES.queueMs);
  const maxBodyKb = int('SS_MAX_BODY_KB', DEFAULTS.maxBodyKb, RANGES.maxBodyKb);
  const firstByteMs = int('SS_FIRST_BYTE_MS', PROPOSED.firstByteMs, [1, 30_000]);
  const totalFirstByteMs = int('SS_TOTAL_FIRST_BYTE_MS', PROPOSED.totalFirstByteMs, RANGES.totalFirstByteMs);

  if (bad.length > 0 || !envName || !siteOrigins || !aliases) {
    return { ok: false, missing: [...new Set(bad)], env: envName };
  }
  const secrets: Secrets = {};
  if (env.CF_AI_TOKEN) secrets.cfAiToken = env.CF_AI_TOKEN;
  if (env.CF_ACCOUNT_ID) secrets.cfAccountId = env.CF_ACCOUNT_ID;
  if (env.NEBIUS_API_KEY) secrets.nebius = env.NEBIUS_API_KEY;
  if (env.NVIDIA_API_KEY) secrets.nvidia = env.NVIDIA_API_KEY;
  if (env.ANTHROPIC_API_KEY) secrets.anthropic = env.ANTHROPIC_API_KEY;
  return {
    ok: true,
    cfg: {
      env: envName, sidSecret, ipSalt, origins: siteOrigins, aliases, mock, mockCanned,
      queueMs, maxBodyBytes: maxBodyKb * 1024, firstByteMs, totalFirstByteMs, relaySecret, sidTtlS: DEFAULTS.sidTtlS, limits, secrets,
    },
  };
}
