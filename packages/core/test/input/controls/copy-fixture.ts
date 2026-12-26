// The core copy table as a lookup the controls can use in a test: the key's text with its named placeholders filled,
// like the shell's resolver does (⟦N1⟧ numbers and ⟦P1⟧ names, in the order of the key's `params`).
import core from '../../../src/copy/en.json';
import type { CopyLookup } from '../../../src/input/controls/control-view';

type Entry = { readonly text?: string; readonly params?: readonly string[] };
const table = core as unknown as Record<string, Entry | undefined>;

export const keyExists = (key: string): boolean => table[key]?.text !== undefined;

export const copy: CopyLookup = (key, values = {}) => {
  const entry = table[key];
  if (entry?.text === undefined) return undefined;
  let n = 0;
  let p = 0;
  return entry.text.replace(/⟦([NP])\d+⟧/g, (_m, kind: string) => {
    const name = entry.params?.[kind === 'N' ? n++ + p : p++ + n];
    return name === undefined ? '' : String(values[name] ?? '');
  });
};
