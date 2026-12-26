// SHA-256 helpers. catalogHash = SHA-256(JCS(catalog.schema.json) + "\n" + CHROME_CONTRACT), lower-case hex: the value
// the browser computes (`catalogHashOf` in core audit/record-store.ts; the two must agree byte for byte) from the schema file
// it already loads and the same constant. The chrome contract is in the hash so a record signed for a plan audited with other
// chrome no longer matches (F01 R2). The parsed JSON is hashed, so line endings and indentation do not change it.
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import { CHROME_CONTRACT } from '../../core/src/audit/chrome-contract';
import type { CatalogHash } from '../../core/src/types';

export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

export function catalogHashOf(catalogSchema: unknown): CatalogHash {
  const text = canonicalize(catalogSchema);
  if (text === undefined) throw new Error('unreachable: parsed JSON always canonicalizes');
  return sha256Hex(`${text}\n${CHROME_CONTRACT}`) as CatalogHash;
}
