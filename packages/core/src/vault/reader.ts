// The read-only view of the vault's values, as text, for drawing a `$vault.<field>` review line
// (D-111, SC 3.3.4). It opens nothing itself: the caller hands in the opener, and only
// ports/direct-action-port.ts holds it (R6). It reads live, and it can neither store nor delete.
import type { PiiValue, VaultReader } from '../types';

export function readerOf(find: (key: string) => PiiValue | undefined, open: (value: PiiValue) => string): VaultReader {
  return {
    reveal(key) {
      const v = find(key);
      return v === undefined ? undefined : open(v);
    },
  };
}
