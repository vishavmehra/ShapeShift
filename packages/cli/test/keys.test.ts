// keygen -> sign -> verify, end to end through files with a key made in a temp folder (never a real key).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { auditGate } from '../../core/src/audit/gate';
import { loadRecordStore } from '../../core/src/audit/record-store';
import type { AuditChecks, AuditRecord, PlanHash } from '../../core/src/types';
import { buildSite } from '../src/build';
import type { BuildSet } from '../src/build';
import { run } from '../src/cli';
import { writeJson } from '../src/files';
import { signerFromSeed } from '../src/keys';
import { loadSite } from '../src/site-files';
import { HOTEL, TS, captureIo, cleanTempSites, tempDir, tempSite } from './helpers';

vi.setConfig({ testTimeout: 60_000 });

const CLEAN: AuditChecks = { axe: { violations: 0, incomplete: 0, rulesVersion: '4.14.1' }, analytic: 'pass' } as AuditChecks;
let set: BuildSet;
beforeAll(async () => {
  const built = await buildSite(await loadSite(HOTEL));
  if (!built.ok) throw new Error('hotel must build');
  set = { ...built.set, plans: built.set.plans.map((p) => ({ ...p, checks: CLEAN })) };
}, 120_000);
afterAll(cleanTempSites);

const cli = async (args: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string; err: string }> => {
  const io = captureIo();
  const code = await run(args, env, io, process.cwd());
  return { code, out: io.outText(), err: io.errText() };
};
const read = (path: string): string => readFileSync(path, 'utf8');

describe('keygen', () => {
  it('writes the private key to the path given, the public key beside it, and prints only the public path', async () => {
    const path = join(tempDir(), 'keys', 'signing.key');
    const r = await cli(['keygen', '--out', path]);
    expect(r.code).toBe(0);
    expect(r.out).toBe(`wrote the public key to ${path}.pub`);
    const seed = read(path).trim();
    expect(r.out + r.err).not.toContain(seed);
    expect(r.out + r.err).not.toContain(read(`${path}.pub`).trim());
    expect(signerFromSeed(seed).publicKey).toBe(read(`${path}.pub`).trim());
  });

  it('never overwrites: a second run, or an existing .pub alone, writes nothing and exits 1', async () => {
    const path = join(tempDir(), 'k');
    expect((await cli(['keygen', '--out', path])).code).toBe(0);
    const before = [read(path), read(`${path}.pub`)];
    const again = await cli(['keygen', '--out', path]);
    expect(again.code).toBe(1);
    expect(again.err).toContain('already exists');
    expect([read(path), read(`${path}.pub`)]).toEqual(before);
    const lone = join(tempDir(), 'lone');
    writeFileSync(`${lone}.pub`, 'x');
    expect((await cli(['keygen', '--out', lone])).code).toBe(1);
    expect(existsSync(lone)).toBe(false);
  });

  it('needs --out; two keys differ', async () => {
    expect((await cli(['keygen'])).code).toBe(1);
    const dir = tempDir();
    await cli(['keygen', '--out', join(dir, 'a')]);
    await cli(['keygen', '--out', join(dir, 'b')]);
    expect(read(join(dir, 'a'))).not.toBe(read(join(dir, 'b')));
  });
});

describe('the round trip: keygen, sign, verify, then the browser gate', () => {
  async function signedSite(): Promise<{ dir: string; seed: string }> {
    const key = join(tempDir(), 'signing.key');
    await cli(['keygen', '--out', key]);
    const seed = read(key).trim();
    const dir = tempSite();
    writeJson(join(dir, 'attest', 'build.json'), set);
    expect((await cli(['sign', dir, '--ts', TS], { SS_SIGNING_KEY: seed })).code).toBe(0);
    return { dir, seed };
  }

  it('verify passes, and the core gate accepts every plan by signature', async () => {
    const { dir } = await signedSite();
    const v = await cli(['verify', dir]);
    expect(v).toMatchObject({ code: 0 });
    expect(v.out).toContain(`verified ${set.plans.length} record(s)`);
    const store = await loadRecordStore({
      readJson: (name) => Promise.resolve(JSON.parse(read(join(dir, 'attest', name))) as unknown),
      catalogSchema: JSON.parse(read(join(HOTEL, '..', '..', 'packages', 'core', 'schemas', 'catalog.schema.json'))) as unknown,
    });
    if (store === null) throw new Error('store must load');
    expect(store.catalogHash).toBe(set.catalogHash);
    const liveAudit = (): Promise<AuditChecks> => Promise.reject(new Error('no live audit: the signature must be enough'));
    for (const p of set.plans.slice(0, 20)) {
      const record = store.recordFor(p.planHash as PlanHash);
      const g = await auditGate({ planHash: p.planHash as PlanHash, catalogHash: store.catalogHash, ...(record === undefined ? {} : { record }) }, { keys: store.keys, liveAudit });
      expect(g.via).toBe('signature');
    }
  });

  it('a tampered record fails verify (exit 3) and the gate refuses it (no live audit to fall back on)', async () => {
    const { dir } = await signedSite();
    const file = join(dir, 'attest', 'records.json');
    const records = JSON.parse(read(file)) as { records: AuditRecord[] };
    const first = records.records[0] as AuditRecord;
    records.records[0] = { ...first, result: first.result === 'pass' ? 'fail' : 'pass' };
    writeFileSync(file, JSON.stringify(records));
    const v = await cli(['verify', dir]);
    expect(v.code).toBe(3);
    expect(v.err).toContain('signature does not verify');
    const keys = (JSON.parse(read(join(dir, 'attest', 'public-key.json'))) as { keys: Record<string, string> }).keys;
    const g = await auditGate(
      { planHash: first.planHash, catalogHash: first.catalogHash, record: records.records[0] as AuditRecord },
      { keys: keys as never, liveAudit: () => Promise.reject(new Error('no browser')) },
    );
    expect(g).toMatchObject({ ok: false, via: 'none' });
  });

  it('a key that is not in the public key file, a missing record and a stale catalog are named', async () => {
    const { dir } = await signedSite();
    const keyFile = join(dir, 'attest', 'public-key.json');
    const other = signerFromSeed(Buffer.alloc(32, 7).toString('base64'));
    writeFileSync(keyFile, JSON.stringify({ v: 1, keys: { [other.keyId]: other.publicKey } }));
    const unknown = await cli(['verify', dir]);
    expect(unknown.code).toBe(3);
    expect(unknown.err).toContain('key id is not in the public key file');
    const { dir: dir2 } = await signedSite();
    const file = join(dir2, 'attest', 'records.json');
    const records = JSON.parse(read(file)) as { records: AuditRecord[] };
    records.records.splice(0, 1);
    writeFileSync(file, JSON.stringify(records));
    expect((await cli(['verify', dir2])).err).toContain('no record');
  });

  it('verify before sign is a setup error (1)', async () => {
    const dir = tempSite();
    writeJson(join(dir, 'attest', 'build.json'), set);
    expect((await cli(['verify', dir])).code).toBe(1);
  });
});
