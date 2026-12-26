// Locale completeness (content.md section 3.3, gap CN-07): next to each en.json, every other locale file
// (hi.json and later ones) holds every key of en.json, with the same placeholder tokens (the ⟦N1⟧ and ⟦P1⟧
// of fidelity invariant I4), the same params, the same boundTo (I7) and the same noModel flag (D-78).
// Today only en.json exists, so the real folders pass; the cases below prove the check fails the moment a
// locale file is missing a key or changes a token. Messages name keys and files, never copy text.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { sameTokenMultiset } from '../../src/text/placeholders';
import { missingKeys, tokenNames } from '../../src/text/tables';
import type { ActionName, CopyEntry, CopyKey, CopyTable, CopyTableMeta } from '../../src/types';

type Raw = Record<string, unknown>;
const readJson = (path: string): Raw => JSON.parse(readFileSync(path, 'utf8')) as Raw;

/** `meta` split from the keyed entries, as buildCopyTable does, without its other checks (those run elsewhere). */
function tableOf(file: Raw): CopyTable {
  const entries = new Map<CopyKey, CopyEntry>();
  for (const [key, value] of Object.entries(file)) if (key !== 'meta') entries.set(key as CopyKey, value as CopyEntry);
  return { meta: file['meta'] as CopyTableMeta, entries };
}

/** Which param fills which token, in a form two entries can be compared by. */
const namesOf = (e: CopyEntry): string => JSON.stringify([...tokenNames(e)].sort());

/** What `other` gets wrong against `base`, one line per fault. */
function localeProblems(base: CopyTable, other: CopyTable): string[] {
  const out: string[] = missingKeys(base, other).map((key) => `missing key ${key}`);
  for (const [key, b] of base.entries) {
    const o = other.entries.get(key);
    if (o === undefined) continue;
    if (!sameTokenMultiset(b.text, o.text)) out.push(`${key}: placeholder tokens differ`);
    // Params follow token order of first appearance, so a translation that reorders tokens reorders its params: compare what each token is filled with.
    if (namesOf(b) !== namesOf(o)) out.push(`${key}: params differ`);
    if (b.boundTo !== o.boundTo) out.push(`${key}: boundTo differs`);
    if ((b.noModel ?? false) !== (o.noModel ?? false)) out.push(`${key}: noModel differs`);
  }
  return out;
}

/**
 * Every other locale file of one copy folder against its English base. A locale file is `<lang>.json` or
 * `<prefix>.<lang>.json` (the public table is `public.en.json`, so `public.hi.json` is its Hindi file); each
 * prefix is its own group with its own `en` base. Any other json file is not a locale file and is not judged.
 */
function folderProblems(dir: string): string[] {
  if (!existsSync(join(dir, 'en.json'))) return [`${dir}: no en.json`];
  const groups = new Map<string, Map<string, string>>();
  for (const f of readdirSync(dir)) {
    const m = /^(?:(.+)\.)?([a-z]{2,3}(?:-[A-Za-z0-9]+)*)\.json$/.exec(f);
    if (m === null) continue;
    const prefix = m[1] ?? '';
    groups.set(prefix, (groups.get(prefix) ?? new Map<string, string>()).set(m[2] ?? '', f));
  }
  const out: string[] = [];
  for (const [prefix, files] of [...groups].sort(([x], [y]) => x.localeCompare(y))) {
    const baseName = files.get('en');
    if (baseName === undefined) {
      out.push(`${prefix}: locale files with no ${prefix}.en.json`);
      continue;
    }
    const base = tableOf(readJson(join(dir, baseName)));
    for (const [lang, f] of [...files].sort(([x], [y]) => x.localeCompare(y))) {
      if (lang !== 'en') out.push(...localeProblems(base, tableOf(readJson(join(dir, f)))).map((p) => `${f}: ${p}`));
    }
  }
  return out;
}

const coreCopy = new URL('../../src/copy/', import.meta.url);
const sitesDir = new URL('../../../../sites/', import.meta.url);
const copyFolders = [
  coreCopy,
  ...readdirSync(sitesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(new URL(`${e.name}/copy/`, sitesDir)))
    .map((e) => new URL(`${e.name}/copy/`, sitesDir)),
];
const path = (u: URL): string => fileURLToPath(u);

const BOOK = 'book_room' as ActionName;
const entry = (text: string, extra: Partial<CopyEntry> = {}): CopyEntry => ({ text, ...extra }) as CopyEntry;
const table = (entries: Record<string, CopyEntry>): CopyTable => ({
  meta: { locale: 'en', version: 1 },
  entries: new Map(Object.entries(entries) as [CopyKey, CopyEntry][]),
});

describe('locale completeness of the real copy folders', () => {
  it('finds the engine folder and every site folder, each with an en.json', () => {
    expect(copyFolders.length).toBeGreaterThanOrEqual(2);
    for (const dir of copyFolders) expect(existsSync(join(path(dir), 'en.json')), path(dir)).toBe(true);
  });
  for (const dir of copyFolders) {
    it(`${path(dir).split(/[\\/]/).slice(-3, -1).join('/')}: every other locale file is complete`, () => {
      expect(folderProblems(path(dir))).toEqual([]);
    });
  }
});

describe('localeProblems', () => {
  const base = table({
    'step.dates.title': entry('Choose your dates'),
    'review.total': entry('Total ⟦N1⟧ for ⟦P1⟧', { params: ['total', 'room'], noModel: true }),
    'action.book': entry('Book', { boundTo: BOOK }),
  });

  it('passes a complete translation', () => {
    const hi = table({
      'step.dates.title': entry('अपनी तारीखें चुनें'),
      // Params follow the order tokens first appear in the text: this text opens with ⟦P1⟧, so room comes first.
      'review.total': entry('⟦P1⟧ के लिए कुल ⟦N1⟧', { params: ['room', 'total'], noModel: true }),
      'action.book': entry('बुक करें', { boundTo: BOOK }),
    });
    expect(localeProblems(base, hi)).toEqual([]);
  });
  it('fails when a reordered translation keeps the old params order (it would fill the room name with the total)', () => {
    const hi = table({
      'step.dates.title': entry('x'),
      'review.total': entry('⟦P1⟧ के लिए कुल ⟦N1⟧', { params: ['total', 'room'], noModel: true }),
      'action.book': entry('y', { boundTo: BOOK }),
    });
    expect(localeProblems(base, hi)).toEqual(['review.total: params differ']);
  });
  it('fails on a missing key and names it', () => {
    const hi = table({ 'step.dates.title': entry('x') });
    expect(localeProblems(base, hi)).toEqual(['missing key review.total', 'missing key action.book']);
  });
  it('fails on a dropped, added or changed placeholder token', () => {
    const hi = table({
      'step.dates.title': entry('x ⟦N1⟧'),
      'review.total': entry('कुल ⟦N1⟧', { params: ['total', 'room'], noModel: true }),
      'action.book': entry('बुक करें', { boundTo: BOOK }),
    });
    expect(localeProblems(base, hi)).toEqual(['step.dates.title: placeholder tokens differ', 'review.total: placeholder tokens differ', 'review.total: params differ']);
    const swapped = table({ ...Object.fromEntries(base.entries), 'review.total': entry('⟦N1⟧ ⟦N1⟧ ⟦P1⟧', { params: ['total', 'room'], noModel: true }) });
    expect(localeProblems(base, swapped)).toEqual(['review.total: placeholder tokens differ']);
  });
  it('fails when money copy loses noModel, or an action label loses its binding', () => {
    const hi = table({
      'step.dates.title': entry('x'),
      'review.total': entry('⟦N1⟧ ⟦P1⟧', { params: ['total', 'room'] }),
      'action.book': entry('बुक करें'),
    });
    expect(localeProblems(base, hi)).toEqual(['review.total: noModel differs', 'action.book: boundTo differs']);
  });
});

describe('folderProblems on a folder with a bad hi.json', () => {
  const made: string[] = [];
  afterEach(() => made.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
  const folder = (files: Record<string, unknown>): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-locales-'));
    made.push(dir);
    for (const [name, json] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(json));
    return dir;
  };
  const en = { meta: { locale: 'en' }, a: { text: 'A ⟦N1⟧', params: ['n'] }, b: { text: 'B' } };

  it('passes with only en.json, as the repository stands today', () => {
    expect(folderProblems(folder({ 'en.json': en }))).toEqual([]);
  });
  it('fails, naming the file and the key, when hi.json lacks a key', () => {
    expect(folderProblems(folder({ 'en.json': en, 'hi.json': { meta: { locale: 'hi' }, a: { text: 'ए ⟦N1⟧', params: ['n'] } } }))).toEqual(['hi.json: missing key b']);
  });
  it('fails when a folder has no en.json', () => {
    expect(folderProblems(folder({ 'hi.json': en }))).toHaveLength(1);
  });
});
