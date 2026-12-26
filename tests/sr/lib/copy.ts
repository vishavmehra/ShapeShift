/**
 * The words the specs expect, read from the copy tables and the glossary, never typed here (CLAUDE.md §4.2).
 * If a table is reworded the specs follow it; if a key goes missing they fail loudly.
 */
import { readFileSync } from 'node:fs';
import { escapeRe } from './speech';

const load = (relative: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8')) as Record<string, unknown>;

const SITE = load('../../../sites/hotel/copy/en.json');
const CORE = load('../../../packages/core/src/copy/en.json');
const GLOSSARY = load('../../../sites/hotel/glossary.json') as { names: Record<string, { en: string }>; locked: Record<string, { en: string }> };

const PLACEHOLDER = /⟦[A-Z]\d+⟧/g;

/** The text of a copy key: the hotel's table first, then the engine's. */
export function copyText(key: string): string {
  const entry = (SITE[key] ?? CORE[key]) as { text?: unknown } | undefined;
  if (typeof entry?.text !== 'string') throw new Error(`tests/sr: copy key "${key}" is in neither table`);
  return entry.text;
}

/** A copy key as a pattern: each ⟦X1⟧ placeholder matches any text. */
export function copyPattern(key: string): RegExp {
  const escaped = copyText(key).split(PLACEHOLDER).map(escapeRe);
  return new RegExp(escaped.join('.+?'), 'i');
}

/** A name from the glossary, for example "garden" is "Garden room". */
export function glossaryName(id: string): string {
  const name = GLOSSARY.names[id]?.en;
  if (name === undefined) throw new Error(`tests/sr: name "${id}" is not in sites/hotel/glossary.json`);
  return name;
}

/** A locked term (invariant I4), for example "T.nonRefundable". */
export function lockedTerm(id: string): string {
  const term = GLOSSARY.locked[id]?.en;
  if (term === undefined) throw new Error(`tests/sr: locked term "${id}" is not in sites/hotel/glossary.json`);
  return term;
}

/** Every key whose name matches, for example the messages of all "error.*.required" keys. */
export function copyTextsMatching(keyPattern: RegExp): string[] {
  return Object.keys(SITE)
    .filter((key) => keyPattern.test(key))
    .map((key) => copyText(key));
}

/** The error summary's heading: the site's key, else the engine's generic one. */
export const errorSummaryTitle = (): string => copyText(SITE['error.summary.title'] === undefined ? 'field.error.summary' : 'error.summary.title');
