import { describe, expect, it } from 'vitest';
import { parseAliasMap } from '../src/alias';
import { parseConfig } from '../src/config-parse';
import { DEFAULTS, ENV_VALUES, PROPOSED } from '../src/config';
import type { Env } from '../src/env';
import { ALIAS_MAP, KEY, SALT, SECRET, envWithout, testEnv } from './helpers';

const missing = (o: Env): string[] => {
  const r = parseConfig(testEnv(o));
  return r.ok ? [] : r.missing;
};

describe('parseConfig', () => {
  it('applies the doc defaults (config-and-thresholds.md §7) when tunables are unset', () => {
    const r = parseConfig(testEnv());
    if (!r.ok) throw new Error('expected ok');
    expect(r.cfg.limits).toMatchObject({
      perMin: DEFAULTS.perVisitorMin, perDay: DEFAULTS.perVisitorDay, cap: ENV_VALUES.local.globalDailyCap, // testEnv is SS_ENV=local; the other two environments are in env-values.test.ts
      breakerMs: DEFAULTS.breakerMs, breakerFails: DEFAULTS.breakerFails,
      rpm: PROPOSED.providerRpm, ipMult: PROPOSED.ipMult,
    });
    expect(r.cfg.queueMs).toBe(8000);
    expect(r.cfg.maxBodyBytes).toBe(64 * 1024);
    expect(r.cfg.sidTtlS).toBe(86_400);
  });

  it('D-141: SS_RELAY_SECRET is off when unset or empty; when set it must be long, its own value and not a placeholder', () => {
    const on = parseConfig(testEnv({ SS_RELAY_SECRET: 'r'.repeat(32) }));
    if (!on.ok) throw new Error('expected ok');
    expect(on.cfg.relaySecret).toBe('r'.repeat(32));
    for (const v of [undefined, '']) {
      const off = parseConfig(v === undefined ? testEnv() : testEnv({ SS_RELAY_SECRET: v }));
      if (!off.ok) throw new Error('expected ok');
      expect(off.cfg.relaySecret).toBeNull();
    }
    expect(missing({ SS_RELAY_SECRET: 'r'.repeat(31) })).toContain('SS_RELAY_SECRET'); // too short
    expect(missing({ SS_RELAY_SECRET: SECRET })).toContain('SS_RELAY_SECRET'); // one leak must not open two doors
    expect(missing({ SS_RELAY_SECRET: SALT.padEnd(40, 'x'), SS_IP_SALT: SALT.padEnd(40, 'x') })).toContain('SS_RELAY_SECRET');
    expect(missing({ SS_ENV: 'production', SS_RELAY_SECRET: 'generate-32-random-bytes-base64-xxxxxxxx' })).toContain('SS_RELAY_SECRET'); // copied example
    expect(missing({ SS_ENV: 'local', SS_RELAY_SECRET: 'generate-32-random-bytes-base64-xxxxxxxx' })).toEqual([]);
    expect(JSON.stringify(parseConfig(testEnv({ SS_RELAY_SECRET: 'short-relay-secret-VALUE' })))).not.toContain('short-relay-secret-VALUE');
  });

  it('D-107: SS_TOTAL_FIRST_BYTE_MS defaults to the proposed 45 s and follows its range outside local', () => {
    const r = parseConfig(testEnv());
    if (!r.ok) throw new Error('expected ok');
    expect(r.cfg.totalFirstByteMs).toBe(45_000);
    expect(missing({ SS_ENV: 'production', SS_TOTAL_FIRST_BYTE_MS: '9999' })).toContain('SS_TOTAL_FIRST_BYTE_MS');
    expect(missing({ SS_ENV: 'production', SS_TOTAL_FIRST_BYTE_MS: '55001' })).toContain('SS_TOTAL_FIRST_BYTE_MS');
    expect(missing({ SS_ENV: 'production', SS_TOTAL_FIRST_BYTE_MS: '45x' })).toContain('SS_TOTAL_FIRST_BYTE_MS');
    expect(missing({ SS_ENV: 'production', SS_TOTAL_FIRST_BYTE_MS: '10000' })).toEqual([]);
    expect(missing({ SS_ENV: 'local', SS_TOTAL_FIRST_BYTE_MS: '5000' })).toEqual([]); // local floor is 1
  });

  it('D-107: SS_TOTAL_FIRST_BYTE_MS defaults to the proposed 45 s and follows its range outside local', () => {
    const r = parseConfig(testEnv());
    if (!r.ok) throw new Error('expected ok');
    expect(r.cfg.totalFirstByteMs).toBe(45_000);
    expect(missing({ SS_ENV: 'production', SS_TOTAL_FIRST_BYTE_MS: '9999' })).toContain('SS_TOTAL_FIRST_BYTE_MS');
    expect(missing({ SS_ENV: 'production', SS_TOTAL_FIRST_BYTE_MS: '55001' })).toContain('SS_TOTAL_FIRST_BYTE_MS');
    expect(missing({ SS_ENV: 'production', SS_TOTAL_FIRST_BYTE_MS: '45x' })).toContain('SS_TOTAL_FIRST_BYTE_MS');
    expect(missing({ SS_ENV: 'production', SS_TOTAL_FIRST_BYTE_MS: '10000' })).toEqual([]);
    expect(missing({ SS_ENV: 'local', SS_TOTAL_FIRST_BYTE_MS: '5000' })).toEqual([]); // local floor is 1
  });

  it('names the variable and never echoes a value', () => {
    const r = parseConfig(envWithout({ SS_SID_SECRET: 'short-secret-value' }, 'SS_IP_SALT'));
    expect(r.ok).toBe(false);
    const text = JSON.stringify(r);
    expect(text).toContain('SS_SID_SECRET');
    expect(text).toContain('SS_IP_SALT');
    expect(text).not.toContain('short-secret-value');
    expect(text).not.toContain(KEY);
  });

  it('requires env, origins and an alias map', () => {
    expect(missing({ SS_ENV: 'staging' })).toContain('SS_ENV');
    expect(missing({ SS_SITE_ORIGINS: '' })).toContain('SS_SITE_ORIGINS');
    expect(missing({ SS_SITE_ORIGINS: 'ftp://x.test' })).toContain('SS_SITE_ORIGINS');
    expect(missing({ SS_ALIAS_MAP: '' })).toContain('SS_ALIAS_MAP');
  });

  it('normalises origins (no trailing slash, several entries)', () => {
    const r = parseConfig(testEnv({ SS_SITE_ORIGINS: 'https://a.test/, http://localhost:8781' }));
    if (!r.ok) throw new Error('expected ok');
    expect([...r.cfg.origins]).toEqual(['https://a.test', 'http://localhost:8781']);
  });

  it('enforces doc ranges outside local, relaxes the floor in local (env.template.md §10C)', () => {
    expect(missing({ SS_ENV: 'local', SS_PER_VISITOR_MIN: '1' })).toEqual([]);
    expect(missing({ SS_ENV: 'production', SS_PER_VISITOR_MIN: '1' })).toContain('SS_PER_VISITOR_MIN');
    expect(missing({ SS_ENV: 'production', SS_PER_VISITOR_MIN: '11' })).toContain('SS_PER_VISITOR_MIN');
    expect(missing({ SS_ENV: 'production', SS_QUEUE_MS: '3999' })).toContain('SS_QUEUE_MS');
    expect(missing({ SS_ENV: 'production', SS_PER_VISITOR_MIN: '6' })).toEqual([]);
    expect(missing({ SS_PER_VISITOR_MIN: '6x' })).toContain('SS_PER_VISITOR_MIN');
    expect(missing({ SS_PER_VISITOR_MIN: '0' })).toContain('SS_PER_VISITOR_MIN');
  });

  it('honours the mock provider only in local, and then needs no alias map or keys', () => {
    const r = parseConfig(envWithout({ SS_MOCK_PROVIDER: 'true' }, 'SS_ALIAS_MAP', 'NEBIUS_API_KEY'));
    expect(r.ok && r.cfg.mock).toBe(true);
    expect(r.ok && [...r.cfg.aliases.keys()]).toEqual(['ss-concierge']); // D-43: concierge only
    expect(missing({ SS_ENV: 'preview', SS_MOCK_PROVIDER: 'true' })).toContain('SS_MOCK_PROVIDER');
    expect(missing({ SS_ENV: 'production', SS_MOCK_PROVIDER: 'true' })).toContain('SS_MOCK_PROVIDER');
    expect(missing({ SS_MOCK_PROVIDER: 'yes' })).toContain('SS_MOCK_PROVIDER');
  });

  it('D-43: serves ss-concierge only; other valid aliases in the map are kept out, and a map without it is refused', () => {
    const r = parseConfig(testEnv()); // test map names ss-concierge and ss-writer
    expect(r.ok && [...r.cfg.aliases.keys()]).toEqual(['ss-concierge']);
    const writerOnly = JSON.stringify({ 'ss-writer': { provider: 'nebius', model: 'm', max_tokens: 800, temperature: 0.2 } });
    expect(missing({ SS_ALIAS_MAP: writerOnly })).toContain('SS_ALIAS_MAP');
  });

  it('checks secret lengths (32 / 16 chars minimum)', () => {
    expect(missing({ SS_SID_SECRET: SECRET.slice(0, 31) })).toContain('SS_SID_SECRET');
    expect(missing({ SS_IP_SALT: SALT.slice(0, 15) })).toContain('SS_IP_SALT');
  });
});

describe('parseAliasMap (api-contracts.md §10L)', () => {
  const entry = { provider: 'nebius', model: 'm', max_tokens: 600, temperature: 0.3 };
  const parse = (v: unknown) => parseAliasMap(JSON.stringify(v));

  it('accepts the documented example', () => {
    const m = parseAliasMap(ALIAS_MAP);
    expect(m?.get('ss-concierge')).toMatchObject({ provider: 'nebius', maxTokens: 600, fallbacks: [{ provider: 'workers-ai' }] });
  });

  it('rejects unknown alias names, providers, out-of-range caps and bad fallbacks', () => {
    expect(parse({ 'gpt-4o': entry })).toBeNull();
    expect(parse({ 'ss-writer': { ...entry, provider: 'openai' } })).toBeNull();
    expect(parse({ 'ss-writer': { ...entry, max_tokens: 63 } })).toBeNull();
    expect(parse({ 'ss-writer': { ...entry, max_tokens: 2049 } })).toBeNull();
    expect(parse({ 'ss-writer': { ...entry, max_tokens: 600.5 } })).toBeNull();
    expect(parse({ 'ss-writer': { ...entry, temperature: 1.1 } })).toBeNull();
    expect(parse({ 'ss-writer': { ...entry, temperature: -0.1 } })).toBeNull();
    expect(parse({ 'ss-writer': { ...entry, model: '' } })).toBeNull();
    expect(parse({ 'ss-writer': { ...entry, fallback: { provider: 'workers-ai' } } })).toBeNull();
    expect(parse({ 'ss-writer': { ...entry, fallback: { provider: 'mock', model: 'x' } } })).toBeNull();
    expect(parse({})).toBeNull();
    expect(parse([entry])).toBeNull();
    expect(parseAliasMap('{not json')).toBeNull();
  });
});
