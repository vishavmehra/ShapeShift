// The boxed personal value. PiiValue (types/vault.ts) has no string form: this module is the only
// place that makes one and the only place that opens one. Nothing here ever logs (R6).
import type { PiiValue } from '../types';

const secrets = new WeakMap<object, string>();

class Box {
  // Safe if someone logs, stringifies or templates a box: they see this, never the value.
  toString(): string {
    return '[pii]';
  }
  toJSON(): string {
    return '[pii]';
  }
}

export function box(value: string): PiiValue {
  const b = new Box();
  secrets.set(b, value);
  return Object.freeze(b) as unknown as PiiValue;
}

/**
 * The single way to read a personal value. Only `ports/direct-action-port.ts` should call it, to
 * hand sly_data to the runtime (privacy.md §10I.1). ESLint restricts the import.
 */
export function reveal(value: PiiValue): string {
  return secrets.get(value as unknown as object) ?? '';
}
