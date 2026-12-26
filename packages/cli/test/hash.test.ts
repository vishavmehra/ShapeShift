// catalogHash folds in the chrome contract (F01 R2), and the CLI and the browser compute the same value byte for byte.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CHROME_CONTRACT } from '../../core/src/audit/chrome-contract';
import { catalogHashOf as browserCatalogHash } from '../../core/src/audit/record-store';
import { catalogHashOf } from '../src/hash';

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const SCHEMA = { b: 'x', a: [1, { c: 2 }] };
const JCS = '{"a":[1,{"c":2}],"b":"x"}';

describe('catalogHashOf', () => {
  it('is SHA-256 of the canonical schema, a newline and the chrome contract', () => {
    expect(catalogHashOf(SCHEMA)).toBe(sha(`${JCS}\n${CHROME_CONTRACT}`));
    expect(catalogHashOf(SCHEMA)).not.toBe(sha(JCS));
  });

  it('is what the browser computes from the same schema', async () => {
    expect(await browserCatalogHash(SCHEMA)).toBe(catalogHashOf(SCHEMA));
  });

  it('does not depend on key order, and does depend on content', () => {
    expect(catalogHashOf({ a: [1, { c: 2 }], b: 'x' })).toBe(catalogHashOf(SCHEMA));
    expect(catalogHashOf({ ...SCHEMA, b: 'y' })).not.toBe(catalogHashOf(SCHEMA));
  });
});
