// planHash = SHA-256(JCS(plan without `source`)), lower-case hex (api-contracts §5). `source` is
// excluded so the same layout hashes the same whether it shipped, was cached or was solved live.
import canonicalize from 'canonicalize';
import type { PlanHash, ScreenPlan } from '../types';

export function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function planHash(plan: ScreenPlan, subtle: SubtleCrypto = crypto.subtle): Promise<PlanHash> {
  const withoutSource = Object.fromEntries(Object.entries(plan).filter(([k]) => k !== 'source'));
  const text = canonicalize(withoutSource);
  if (text === undefined) throw new Error('unreachable: plain object always canonicalizes');
  return hex(await subtle.digest('SHA-256', new TextEncoder().encode(text))) as PlanHash;
}
