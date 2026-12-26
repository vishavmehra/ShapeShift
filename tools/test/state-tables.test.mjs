// Where state lives and how long it stays (gaps T-575 and T-605): the storage table (architecture.md 5.1, technical-doc) and the retention table
// (privacy.md 8) tied to the code that keeps them. Two layers:
//   A. always runs (CI included, where docs/ is absent): each row's claim is checked against the code and its constants, so a change of code
//      that breaks a row fails here. The claims are written out below, once.
//   B. runs where docs/ exists: the doc tables are parsed and each row must be one of the rows of layer A, with the same number (7 days, 24 h).
//      A row added to the doc, or a number edited in it, fails until the code and this file agree. docs/ is never committed (CLAUDE.md 5.7).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FLOW_EVENTS_MAX, PLAN_CACHE_DAYS, PLAN_CACHE_MAX_ENTRIES, VAULT_MAX_FIELDS } from '../../packages/core/src/config/thresholds';
import { DAY_MS } from '../../packages/proxy/src/config';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const core = join(root, 'packages/core/src');
const HOURS_24 = 24 * 60 * 60 * 1000;

/** The text of a source file with its comments removed (a mention of sessionStorage in a comment is not a use). */
const code = (path) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const tsFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tsFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
const inCore = (rel) => (statSync(join(core, rel)).isDirectory() ? tsFiles(join(core, rel)) : [join(core, rel)]);
const names = (files) => files.map((f) => relative(core, f).replaceAll('\\', '/')).sort();
const STORAGE = /\b(indexedDB|sessionStorage|localStorage|openDatabase|cookieStore|caches|StorageManager)\b|document\s*\.\s*cookie/;
/** The files of `rels` whose code names a browser store. */
const usingStorage = (...rels) => names(rels.flatMap(inCore).filter((f) => STORAGE.test(code(f))));

// ---- layer A: the rows, against the code ---------------------------------------------------------------------------------------------------------
describe('A. the profile: IndexedDB on this device, encrypted, until the visitor forgets (privacy 8 "Profile")', () => {
  it('the only engine file that names indexedDB is profile/store.ts, and it is encrypted with AES-GCM', () => {
    const named = names(tsFiles(core).filter((f) => /\bindexedDB\b/.test(code(f))));
    expect(named).toEqual(['profile/store.ts']);
    expect(code(join(core, 'profile/crypto.ts'))).toContain('AES-GCM');
  });
  it('forgetting deletes the whole database, and nothing in the profile folder expires on its own', () => {
    expect(names(tsFiles(core).filter((f) => /\bdeleteDatabase\b/.test(code(f))))).toEqual(['profile/idb.ts']);
    for (const f of inCore('profile')) expect(code(f), relative(core, f)).not.toMatch(/\b(expires|expiry|ttl|maxAge|PROFILE_TTL)\b/i);
  });
});

describe('A. flow state: memory plus this tab\'s session storage, handed in by the page (architecture 5.1; privacy 8 "Flow state")', () => {
  it('the engine names no store; it takes a KeyStore, and the events are capped', () => {
    expect(usingStorage('flow', 'shell/flow-log.ts')).toEqual([]);
    expect(code(join(core, 'shell/flow-log.ts'))).toContain('export function storageFlowLog(store: KeyStore');
    const store = code(join(core, 'flow/store.ts'));
    expect(store).toMatch(/log\.length >= FLOW_EVENTS_MAX/);
    expect(store).toMatch(/events\.length > 2 \* FLOW_EVENTS_MAX/); // a restored log may hold at most twice the cap
    expect(FLOW_EVENTS_MAX).toBe(500);
  });
  it('every site that keeps a flow log gives it sessionStorage (the tab), never localStorage', () => {
    const sites = join(root, 'sites');
    const users = readdirSync(sites).flatMap((site) => {
      const js = join(sites, site, 'js');
      return existsSync(js) ? readdirSync(js).filter((f) => f.endsWith('.js')).map((f) => join(js, f)) : [];
    }).filter((f) => /storageFlowLog\(/.test(code(f)));
    expect(users.length).toBeGreaterThan(0);
    for (const f of users) {
      expect(code(f), relative(root, f)).toMatch(/\.sessionStorage\b/);
      expect(code(f), relative(root, f)).not.toMatch(/\blocalStorage\b/);
    }
  });
});

describe('A. the data cache, the vault and the plan cache: memory only, page life (architecture 5.1; privacy 8 "Vault", "Plan cache")', () => {
  it('no file of data/, vault/ or layout/ names a browser store', () => {
    expect(usingStorage('data', 'vault', 'layout')).toEqual([]);
  });
  it('the vault is bounded and can be emptied (Forget me, stop)', () => {
    expect(VAULT_MAX_FIELDS).toBe(10);
    expect(code(join(core, 'vault/vault.ts'))).toMatch(/\bclear: \(\) => store\.clear\(\)/);
  });
  it('the plan cache lives PLAN_CACHE_DAYS days (7), holds at most PLAN_CACHE_MAX_ENTRIES, and is in memory', () => {
    const cache = code(join(core, 'layout/cache.ts'));
    expect(cache).toMatch(/const ttl = PLAN_CACHE_DAYS \* DAY_MS/);
    expect(cache).toMatch(/entries\.size > PLAN_CACHE_MAX_ENTRIES/);
    expect(cache).toMatch(/const DAY_MS = 24 \* 60 \* 60 \* 1000/);
    expect(PLAN_CACHE_DAYS).toBe(7);
    expect(PLAN_CACHE_MAX_ENTRIES).toBe(200);
  });
});

describe('A. the proxy counters: one Durable Object, reset at the UTC day boundary (architecture 5.1; privacy 8 "Rate-limit counters, 24 h")', () => {
  it('a day is 24 hours, the counters roll on the UTC day number, and nothing is kept in KV', () => {
    expect(DAY_MS).toBe(HOURS_24);
    const limiter = code(join(root, 'packages/proxy/src/limiter-core.ts'));
    expect(limiter).toContain('const day = Math.floor(now / DAY_MS)');
    expect(limiter).toMatch(/this\.s = \{ \.\.\.emptyState\(\), day,/);
    const durable = code(join(root, 'packages/proxy/src/limiter-do.ts'));
    expect(durable).toMatch(/storage\.put/);
    expect(durable).not.toMatch(/\bKV\b|KVNamespace/);
  });
});

// ---- layer B: the doc tables, against layer A ------------------------------------------------------------------------------------------------------
const docs = (rel) => join(root, 'docs', rel);
const haveDocs = existsSync(docs('privacy.md')) && existsSync(docs('architecture.md'));

/** The rows of the first pipe table after the heading line, each as trimmed cells with backticks removed. */
function rowsAfter(markdown, heading) {
  const lines = markdown.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === heading);
  if (at < 0) throw new Error(`no heading "${heading}"`);
  const rows = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim().startsWith('|')) rows.push(line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replaceAll('`', '')));
    else if (rows.length > 0) break;
  }
  return rows.slice(2); // the header and the separator
}

describe.skipIf(!haveDocs)('B. privacy.md 8 "Retention" and architecture.md 5.1 "Where state lives" agree with the code', () => {
  const retention = () => Object.fromEntries(rowsAfter(readFileSync(docs('privacy.md'), 'utf8'), '# 8. Retention').map(([what, how]) => [what, how]));
  it('the retention table has exactly the rows layer A checks, with the same numbers', () => {
    const rows = retention();
    expect(Object.keys(rows)).toEqual(['Profile', 'Plan cache', 'Flow state', 'Vault', 'Rate-limit counters', 'Proxy logs (counts)', 'Testing data']);
    expect(rows['Profile']).toMatch(/until .*forget/i);
    expect(rows['Plan cache']).toBe(`${PLAN_CACHE_DAYS} days`);
    expect(rows['Flow state']).toMatch(/tab session/i);
    expect(rows['Vault']).toMatch(/page life/i);
    expect(rows['Rate-limit counters']).toBe(`${DAY_MS / 3_600_000} h`);
  });
  it('the storage table has exactly the states layer A checks, in memory or on the device as the code does it', () => {
    const rows = rowsAfter(readFileSync(docs('architecture.md'), 'utf8'), '## 5.1 Where state lives');
    const by = Object.fromEntries(rows.map(([state, , storage, lifetime]) => [state, { storage, lifetime }]));
    expect(Object.keys(by)).toEqual(['Needs profile', 'Flow state', 'Data cache', 'Vault', 'Plan cache', 'Runtime history', 'Proxy counters', 'Model weights']);
    expect(by['Needs profile'].storage).toMatch(/IndexedDB/);
    expect(by['Flow state'].storage).toMatch(/Memory \+ sessionStorage/);
    expect(by['Flow state'].lifetime).toContain('FLOW_EVENTS_MAX');
    for (const memory of ['Data cache', 'Vault', 'Plan cache']) expect(by[memory].storage, memory).toMatch(/^Memory/);
    expect(by['Plan cache'].lifetime).toMatch(/Page life/);
    expect(by['Proxy counters'].storage).toMatch(/Durable Object|storage\.get/);
    expect(by['Proxy counters'].lifetime).toMatch(/UTC day/);
  });
});
