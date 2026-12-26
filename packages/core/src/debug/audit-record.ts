// `ShapeShift.debug.currentAuditRecord()` (api-contracts §9, security.md §9L; T-701): the signed audit record of the screen on show, read only.
// It is there in production on purpose: a judge or an owner checks the signature in DevTools (security.md §9L), and the record holds only what that
// check needs: two hashes, the result, the check counts, the time, the key id and the signature. No page content, no answer, no profile (R6).
// Two guards keep it that way: a value is kept only when the compiled AuditRecord schema accepts it (`additionalProperties: false`, so an extra
// field fails), and what is kept is a fresh frozen copy of exactly those fields, so a caller can neither change it nor reach anything else.
// A screen that passed by the live audit has no signed record: the answer is `null`, never a made-up one.
// `ShapeShift.publicKey` (T-268) is the other half of the check: the base64 raw Ed25519 public key the site ships in `attest/public-key.json` (a public key, nothing private),
// read only. The shell hands the loaded keys to `rememberKeys`; until it does, or when the site has no key file, the answer is the empty string.
import { auditRecord as isAuditRecord } from '../compile/generated/validators.browser.generated';
import type { PublicKeys } from '../audit/attest';
import type { AuditRecord } from '../types';

let current: AuditRecord | null = null;
let keys: Readonly<Record<string, string>> = Object.freeze({});

/** A frozen copy of exactly the AuditRecord fields, or null when `value` is not a well-formed record. */
export function recordFrom(value: unknown): AuditRecord | null {
  if (!isAuditRecord(value)) return null;
  const r = value as AuditRecord;
  return Object.freeze({
    planHash: r.planHash,
    catalogHash: r.catalogHash,
    result: r.result,
    checks: Object.freeze({
      axe: Object.freeze({ violations: r.checks.axe.violations, incomplete: r.checks.axe.incomplete, rulesVersion: r.checks.axe.rulesVersion }),
      analytic: r.checks.analytic,
    }),
    ts: r.ts,
    keyId: r.keyId,
    sig: r.sig,
  });
}

/**
 * The record the I5 gate carried for a committed screen (`screen.gate.record`, shell/surface.ts GateEvidence), checked. The field is read as
 * unknown, so a shell that does not pass it gives null and one that does is picked up without a change here.
 */
export function recordOfScreen(screen: object): AuditRecord | null {
  const gate: unknown = Reflect.get(screen, 'gate');
  return typeof gate === 'object' && gate !== null ? recordFrom(Reflect.get(gate, 'record')) : null;
}

/** Remember the record of the screen now on show (null: it passed by the live audit, or there is no screen). */
export function rememberRecord(record: AuditRecord | null): void {
  current = record;
}

/** The record of the screen on show, or null. Frozen: safe to hand out. */
export function currentAuditRecord(): AuditRecord | null {
  return current;
}

/** Remember the site's public keys (key id to base64 raw key), as `loadRecordStore` read them; anything but a string is left out. */
export function rememberKeys(next: PublicKeys | undefined): void {
  keys = Object.freeze(Object.fromEntries(Object.entries(next ?? {}).filter((e) => typeof e[1] === 'string')));
}

/**
 * `ShapeShift.publicKey`: the key of the record on show (its `keyId`), else the one key the site has, else ''. Never a guess between several keys, never a key
 * that did not sign what is shown.
 */
export function currentPublicKey(): string {
  if (current !== null) return keys[current.keyId] ?? '';
  const all = Object.values(keys);
  return all.length === 1 ? (all[0] ?? '') : '';
}

const API_NAME = 'ShapeShift';
const KEY_PROPERTY = 'publicKey';

function withPublicKey<T extends object>(target: T): T {
  Object.defineProperty(target, KEY_PROPERTY, { get: currentPublicKey, configurable: true, enumerable: false });
  return target;
}

/**
 * Puts `{ debug: { currentAuditRecord } }` on `host` as `ShapeShift` (not enumerable, frozen), or adds `debug` to a `ShapeShift` object that is
 * already there and has none. A `ShapeShift` that is anything else, or sealed, is left alone. Returns how to take it off again.
 */
export function installDebugApi(host: object = globalThis): () => void {
  const debug = Object.freeze({ currentAuditRecord });
  const nothing = (): void => undefined;
  try {
    const existing: unknown = Reflect.get(host, API_NAME);
    if (existing === undefined) {
      const api = Object.freeze(withPublicKey({ debug }));
      Object.defineProperty(host, API_NAME, { value: api, configurable: true, enumerable: false, writable: false });
      return () => void (Reflect.get(host, API_NAME) === api && Reflect.deleteProperty(host, API_NAME));
    }
    if (typeof existing === 'object' && existing !== null && !('debug' in existing)) {
      Object.defineProperty(existing, 'debug', { value: debug, configurable: true, enumerable: false, writable: false });
      const keyed = !(KEY_PROPERTY in existing);
      if (keyed) withPublicKey(existing);
      return () => {
        if (Reflect.get(existing, 'debug') === debug) Reflect.deleteProperty(existing, 'debug');
        if (keyed) Reflect.deleteProperty(existing, KEY_PROPERTY);
      };
    }
  } catch {
    // a frozen or foreign host: the page keeps working without the DevTools check
  }
  return nothing;
}
