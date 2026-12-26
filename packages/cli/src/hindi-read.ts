// The Hindi-only reader (T-634): what a person who reads no Latin letters is left with on a screen. It takes a rendered
// Tree, collects the words of every control and heading, strips the Latin letters, and asks whether anything readable
// survives (a Devanagari letter, a digit or the rupee sign). The same rule as the browser-level reader in tests/support/hindi.ts,
// applied to every plan at build time. PURE: no browser, no file, no model.
import type { Tree } from '../../core/src/compile/render';
import { HINDI } from './hindi-config';

/** What kind of control or heading a string belongs to. Words only, so a report can say "a button" and not show a value. */
export type Kind = 'button' | 'field' | 'choice' | 'option' | 'card' | 'change' | 'heading' | 'undo' | 'help' | 'trust' | 'progress';

export interface Seen {
  readonly kind: Kind;
  readonly tag: string;
  readonly text: string;
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const records = (x: unknown): readonly Record<string, unknown>[] => (Array.isArray(x) ? x.filter(isRecord) : []);

/** The attribute that carries each element's own words. */
const ATTRS: Readonly<Record<string, readonly (readonly [string, Kind])[]>> = {
  'ss-button': [['label', 'button']],
  'ss-text': [['label', 'field']],
  'ss-stepper': [['label', 'field']],
  'ss-date': [['label', 'field']],
  'ss-choice-list': [['legend', 'choice']],
  'ss-heading': [['text', 'heading']],
  'ss-undo': [['label', 'undo']],
  'ss-help': [['label', 'help']],
  'ss-trust': [['label', 'trust']],
  'ss-progress': [['text', 'progress']],
};

/** Every control and heading word in the tree, in document order. Properties are the data-made parts: choice rows, cards, review changes. */
export function seenIn(tree: Tree): Seen[] {
  const out: Seen[] = [];
  const add = (tag: string, kind: Kind, text: unknown): void => {
    if (typeof text === 'string' && text !== '') out.push({ kind, tag, text });
  };
  for (const [attr, kind] of ATTRS[tree.tag] ?? []) add(tree.tag, kind, tree.attrs[attr]);
  const props = tree.props ?? {};
  for (const item of records(props['items'])) {
    if (tree.tag === 'ss-choice-cards') {
      add(tree.tag, 'card', item['title']);
      add(tree.tag, 'button', item['button']);
    } else add(tree.tag, 'option', item['label']);
  }
  for (const group of records(props['groups'])) add(tree.tag, 'change', group['changeLabel']);
  for (const child of tree.children ?? []) out.push(...seenIn(child));
  return out;
}

const LATIN = /[A-Za-z]+/g;
const READABLE = /[\p{Script=Devanagari}0-9\u20B9]/u;

/** True when the text, with its Latin letters taken out, still has a Devanagari letter, a digit or the rupee sign. */
export const readable = (text: string): boolean => READABLE.test(text.replace(LATIN, ' '));

/** A string a copy table cannot change: a name the glossary keeps as written, or a value the site's data supplies. */
export interface Known {
  readonly text: string;
  readonly reason: 'name' | 'data';
}

export type Verdict = { readonly kind: 'ok' } | { readonly kind: 'finding'; readonly reason: Known['reason'] } | { readonly kind: 'fail' };

/**
 * ok: something readable is left. finding: nothing is, but every Latin letter belongs to a known name or data value
 * (the site's data, which a Hindi copy table cannot translate). fail: Latin-only words that the copy itself wrote.
 * The known strings are taken out first, so a digit inside a data value does not count as readable.
 */
export function judge(text: string, known: readonly Known[]): Verdict {
  let rest = text;
  let reason: Known['reason'] | undefined;
  for (const k of known) {
    if (k.text !== '' && rest.includes(k.text)) {
      rest = rest.split(k.text).join(' ');
      reason = reason ?? k.reason;
    }
  }
  if (readable(rest)) return { kind: 'ok' };
  return reason !== undefined && !/[A-Za-z]/.test(rest) ? { kind: 'finding', reason } : { kind: 'fail' };
}

/** The longest first, so a name that contains another is taken out whole. */
export const byLength = (a: Known, b: Known): number => b.text.length - a.text.length || (a.text < b.text ? -1 : 1);

/** The report keeps this many characters of a failing string: enough to find it, not a paragraph. */
export const excerpt = (text: string): string => text.slice(0, HINDI.excerptChars);
