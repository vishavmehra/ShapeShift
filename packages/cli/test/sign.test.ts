import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyAuditRecord } from '../../core/src/audit/attest';
import type { PublicKeys } from '../../core/src/audit/attest';
import * as validators from '../../core/src/compile/generated/validators.generated';
import { AUDIT_RECORDS_VERSION } from '../../core/src/types';
import type { AuditRecord, Base64 } from '../../core/src/types';
import { buildSite } from '../src/build';
import type { BuildSet } from '../src/build';
import { run } from '../src/cli';
import { jsonText, writeJson } from '../src/files';
import { signerFromSeed } from '../src/keys';
import { signSet, timestampFrom } from '../src/sign';
import { loadSite } from '../src/site-files';
import { HOTEL, TS, captureIo, cleanTempSites, ephemeralSeed, tempSite } from './helpers';

// Building and signing the whole hotel set is CPU work; a busy CI machine needs more than 5 s.
vi.setConfig({ testTimeout: 60_000 });

let set: BuildSet;
beforeAll(async () => {
  const built = await buildSite(await loadSite(HOTEL));
  if (!built.ok) throw new Error('hotel must build');
  set = built.set;
}, 120_000);
afterAll(cleanTempSites);

/** A temp site that already has its build set, so these tests do not rebuild. */
function builtSite(): string {
  const dir = tempSite();
  writeJson(join(dir, 'attest', 'build.json'), set);
  return dir;
}

const flip = (b64: string): Base64 => ((b64[0] === 'A' ? 'B' : 'A') + b64.slice(1)) as Base64;

describe('sign then verify with core attest.ts (WebCrypto Ed25519)', () => {
  it('every record verifies and matches the AuditRecord schema', async () => {
    const signer = signerFromSeed(ephemeralSeed());
    const { records, keys } = await signSet(set, signer, TS as never);
    expect(records.records).toHaveLength(set.plans.length);
    expect(records.v).toBe(AUDIT_RECORDS_VERSION);
    expect(keys.v).toBe(1);
    for (const r of records.records) {
      expect(await verifyAuditRecord(r, keys.keys)).toBe('valid');
      expect(validators.auditRecord(r)).toBe(true);
      expect(r.catalogHash).toBe(set.catalogHash);
    }
  });

  it('a build-static set signs as "fail": nothing says axe or the analytic checks ran', async () => {
    const { records } = await signSet(set, signerFromSeed(ephemeralSeed()), TS as never);
    for (const r of records.records) {
      expect(r.result).toBe('fail');
      expect(r.checks.axe.rulesVersion).toBe('not-run');
    }
  });

  it('result comes from the checks: clean checks sign as pass, and incomplete is a failure', async () => {
    const signer = signerFromSeed(ephemeralSeed());
    const clean = { axe: { violations: 0, incomplete: 0, rulesVersion: '4.14.1' }, analytic: 'pass' } as const;
    const first = set.plans[0];
    if (first === undefined) throw new Error('no plans');
    const mixed: BuildSet = {
      ...set,
      plans: [
        { ...first, checks: clean },
        { ...first, checks: { ...clean, axe: { ...clean.axe, incomplete: 1 } } },
        { ...first, checks: { ...clean, analytic: 'fail' } },
      ],
    };
    const { records, keys } = await signSet(mixed, signer, TS as never);
    expect(records.records.map((r) => r.result)).toEqual(['pass', 'fail', 'fail']);
    for (const r of records.records) expect(await verifyAuditRecord(r, keys.keys)).toBe('valid');
  });
});

describe('tamper fails verification', () => {
  let rec: AuditRecord;
  let keys: PublicKeys;
  beforeAll(async () => {
    const signed = await signSet(set, signerFromSeed(ephemeralSeed()), TS as never);
    rec = signed.records.records[0] as AuditRecord;
    keys = signed.keys.keys;
  });

  it.each([
    ['result', (r: AuditRecord): AuditRecord => ({ ...r, result: 'pass' })],
    ['planHash', (r: AuditRecord): AuditRecord => ({ ...r, planHash: '0'.repeat(64) as AuditRecord['planHash'] })],
    ['catalogHash', (r: AuditRecord): AuditRecord => ({ ...r, catalogHash: '1'.repeat(64) as AuditRecord['catalogHash'] })],
    ['ts', (r: AuditRecord): AuditRecord => ({ ...r, ts: '2027-01-05T00:00:00Z' as AuditRecord['ts'] })],
    ['sig', (r: AuditRecord): AuditRecord => ({ ...r, sig: flip(r.sig) })],
  ])('a changed %s is invalid', async (_name, change) => {
    expect(await verifyAuditRecord(change(rec), keys)).toBe('invalid');
  });

  it('another key is invalid, an unlisted key id is unknown', async () => {
    const other = signerFromSeed(ephemeralSeed(), rec.keyId);
    expect(await verifyAuditRecord(rec, { [rec.keyId]: other.publicKey as Base64 })).toBe('invalid');
    expect(await verifyAuditRecord(rec, {})).toBe('unknown-key');
  });
});

describe('determinism', () => {
  it('the same key, set and ts give byte-identical files; another ts changes them', async () => {
    const seed = ephemeralSeed();
    const a = await signSet(set, signerFromSeed(seed), TS as never);
    const b = await signSet(set, signerFromSeed(seed), TS as never);
    expect(jsonText(a.records)).toBe(jsonText(b.records));
    expect(jsonText(a.keys)).toBe(jsonText(b.keys));
    const c = await signSet(set, signerFromSeed(seed), '2027-01-05T00:00:00Z' as never);
    expect(jsonText(c.records)).not.toBe(jsonText(a.records));
  });

  it('timestamps come from the flag or SOURCE_DATE_EPOCH, never the clock', () => {
    expect(timestampFrom(TS, undefined)).toBe(TS);
    expect(timestampFrom(undefined, '1799057520')).toBe(TS);
    expect(() => timestampFrom(undefined, undefined)).toThrow(/no timestamp/);
    expect(() => timestampFrom('yesterday', undefined)).toThrow(/not YYYY/);
  });
});

describe('the sign command', () => {
  const SEED = ephemeralSeed();

  it('missing key: clear message, exit 1, nothing written', async () => {
    const dir = builtSite();
    const io = captureIo();
    expect(await run(['sign', dir, '--ts', TS], {}, io, process.cwd())).toBe(1);
    expect(io.errText()).toContain('SS_SIGNING_KEY is not set');
    expect(existsSync(join(dir, 'attest', 'records.json'))).toBe(false);
    expect(existsSync(join(dir, 'attest', 'public-key.json'))).toBe(false);
  }, 120_000);

  it('a malformed key is refused without echoing it', async () => {
    const dir = builtSite();
    const bad = 'not-a-seed-but-secret-looking-text';
    const io = captureIo();
    expect(await run(['sign', dir, '--ts', TS], { SS_SIGNING_KEY: bad }, io, process.cwd())).toBe(1);
    expect(io.errText()).not.toContain(bad);
    expect(io.errText()).toContain('32-byte Ed25519 seed');
  }, 120_000);

  it('no build file, no timestamp and a bad key id are all exit 1', async () => {
    const dir = tempSite();
    const env = { SS_SIGNING_KEY: SEED };
    expect(await run(['sign', dir, '--ts', TS], env, captureIo(), process.cwd())).toBe(1);
    writeJson(join(dir, 'attest', 'build.json'), set);
    expect(await run(['sign', dir], env, captureIo(), process.cwd())).toBe(1);
    expect(await run(['sign', dir, '--ts', TS, '--key-id', 'Bad Id'], env, captureIo(), process.cwd())).toBe(1);
  }, 120_000);

  it('end to end through files: build, sign, read back, verify; signing twice is byte-identical', async () => {
    const dir = tempSite();
    const env = { SS_SIGNING_KEY: SEED, SOURCE_DATE_EPOCH: '1799057520' };
    expect(await run(['build', dir, '--no-search'], {}, captureIo(), process.cwd())).toBe(0);
    expect(await run(['sign', dir], env, captureIo(), process.cwd())).toBe(0);
    const file = (name: string): string => readFileSync(join(dir, 'attest', name), 'utf8');
    const first = [file('build.json'), file('records.json'), file('public-key.json')];
    const records = JSON.parse(first[1] as string) as { keyId: string; records: AuditRecord[] };
    const keys = (JSON.parse(first[2] as string) as { keys: PublicKeys }).keys;
    expect(Object.keys(keys)).toEqual([records.keyId]);
    expect(records.records.length).toBeGreaterThan(0);
    for (const r of records.records) expect(await verifyAuditRecord(r, keys)).toBe('valid');
    expect(await run(['build', dir, '--no-search'], {}, captureIo(), process.cwd())).toBe(0);
    expect(await run(['sign', dir], env, captureIo(), process.cwd())).toBe(0);
    expect([file('build.json'), file('records.json'), file('public-key.json')]).toEqual(first);
    // the private seed is in no output file
    for (const text of first) expect(text).not.toContain(SEED);
  }, 180_000);
});
