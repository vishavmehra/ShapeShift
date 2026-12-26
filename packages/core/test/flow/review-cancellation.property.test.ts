// Independent check (B13, verifier; NEW-17, I4 and I8). The hotel review has three groups, not four: the locked cancellation
// term is a line in the PRICE group. Over the real hotel (spec, contracts, glossary, and the answers the real backend gives),
// in every mode and for every room:
//   - the review is three groups, and the cancellation line sits with the money lines (total, fees), once;
//   - its value is the glossary's locked wording, character for character, never reworded or cut (I4);
//   - the review is refused if that line is left out of the spec (I8: no hidden detail), in every mode.
// Negative: the same rendering, with the glossary term changed by one word, is caught by the comparison.
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import { displayOf } from '../../src/compile/render/values';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { priceFieldsOf } from '../../src/compile/schema-path';
import { createDataStore } from '../../src/data/store';
import { initialState } from '../../src/flow/state';
import { loadSiteSpec } from '../../src/flow/site-spec';
import { deriveFor } from '../../src/shell/modes';
import type { Mode } from '../../src/shell/modes';
import { createScreens } from '../../src/shell/screens';
import type { Glossary, ScreenPlan } from '../../src/types';
import { reveal } from '../../src/vault/pii';
import { createVault } from '../../src/vault/vault';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { createHotelBackend } from '../../../../sites/hotel/backend/hotel-backend.js';
import { memoryStore } from '../../../../sites/hotel/backend/stores.js';
import { contracts } from '../../../../sites/hotel/backend/contracts.js';
import { loadSite } from '../../../../sites/hotel/test/load-site.js';
import { hotelActions, hotelGraph } from './hotel';
import { basis, copy, hasCopy } from './real-hotel';

const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];
const graph = hotelGraph();
const site = loadSite() as { rooms: { rooms: { id: string; cancellation: string }[] }; glossary: Glossary };
/** The glossary's locked terms looked up by a plain string (the site data names them by id; the type wants `T.<id>`). */
const locked = site.glossary.locked as Readonly<Record<string, { en: string; hi: string } | undefined>>;
const specJson = JSON.parse(readFileSync(new URL('../../../../sites/hotel/shapeshift-spec.json', import.meta.url), 'utf8')) as {
  review: { review: { id: string; lines: { term: string }[] }[] };
};
const quoteContract = hotelActions.find((a) => a.name === 'quote_stay');
const REVIEW = {
  reviewDetails: (contracts as unknown as Record<string, { reviewDetails?: string[] }>)['book_room']?.reviewDetails ?? [],
  aliases: { room: 'name', cancellation: 'cancellationTerm' },
  priceFields: priceFieldsOf(quoteContract?.outputSchema as never),
};
const PRICES = new Set(REVIEW.priceFields);
const CANCELLATION = 'assistant.label.cancellation';
const MONEY_LINE = 'assistant.label.total';

const spec = (lines: (l: { term: string }) => boolean) => {
  const loaded = loadSiteSpec(
    { ...specJson, review: { review: specJson.review.review.map((g) => ({ ...g, lines: g.lines.filter(lines) })) } },
    { graph, actions: hotelActions, hasCopy },
  );
  if (!loaded.ok) throw new Error(loaded.errors.map((e) => e.detail).join('; '));
  return loaded.spec;
};
const realSpec = spec(() => true);
const withoutCancellation = spec((l) => l.term !== CANCELLATION);

/** The review step's pages in `mode`, or the refusal. */
async function reviewPages(mode: Mode, siteSpec: typeof realSpec): Promise<readonly ScreenPlan[] | string> {
  const screens = createScreens({
    ...basis,
    spec: siteSpec,
    catalogView: LIVE_CATALOG,
    validatePlan: liveValidators.plan,
    viewportHeightPx: () => 844,
    review: (action) => (action === 'book_room' ? REVIEW : undefined),
  });
  const step = graph.steps.find((s) => s.kind === 'review');
  if (!step) throw new Error('the hotel flow has no review step');
  const r = await screens(step, deriveFor(mode), initialState(graph));
  return r.ok ? r.pages : r.errors.map((e) => `${e.code} ${e.detail}`).join('; ');
}

/** What the real backend answers for a stay in `room`, put where the screen reads it. */
function answers(room: string) {
  const backend = createHotelBackend({ ...loadSite(), store: memoryStore(), clock: () => new Date('2026-12-21T06:30:00Z') }) as unknown as {
    actions: Record<string, (args: unknown) => unknown>;
  };
  const stay = { room, checkIn: '2027-02-10', nights: 2, guests: 1 };
  const data = createDataStore();
  data.put('quote_stay' as never, backend.actions['quote_stay']?.(stay) as never);
  data.put('get_room_details' as never, backend.actions['get_room_details']?.({ room }) as never);
  return data;
}

type Group = { lines: { term: string; value: string }[] };
const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
function groupsOf(pages: readonly ScreenPlan[], room: string, locale: string, glossary: Glossary): Group[] {
  const vault = createVault();
  vault.set('guestName', 'Asha Rao');
  vault.set('guestEmail', 'asha@example.com');
  const env: RenderEnv = {
    copy,
    glossary,
    locale,
    data: answers(room),
    currencyOf: (leaf) => (PRICES.has(leaf) ? 'INR' : undefined),
    vault: vault.reader(reveal),
  };
  return pages.flatMap((page) => {
    const r = renderPlan(page, env);
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    return all(r.value).filter((n) => n.tag === 'ss-review').flatMap((n) => n.props?.['groups'] as Group[]);
  });
}

const label = (key: string): string => {
  const entry = (JSON.parse(readFileSync(new URL('../../../../sites/hotel/copy/en.json', import.meta.url), 'utf8')) as Record<string, { text: string }>)[key];
  if (!entry) throw new Error(`no hotel copy for ${key}`);
  return entry.text;
};
const CANCEL_LABEL = label(CANCELLATION);
const TOTAL_LABEL = label(MONEY_LINE);

/** What is wrong with how the cancellation term is shown; empty when nothing is. */
function problems(groups: Group[], expected: string): string[] {
  const out: string[] = [];
  if (groups.length !== 3) out.push(`${groups.length} groups, the review has three (NEW-17)`);
  const lines = groups.flatMap((g) => g.lines.filter((l) => l.term === CANCEL_LABEL));
  if (lines.length !== 1) out.push(`${lines.length} cancellation lines, one expected`);
  else if (lines[0]?.value !== expected) out.push(`cancellation reads "${lines[0]?.value}", the glossary says "${expected}"`);
  const home = groups.find((g) => g.lines.some((l) => l.term === CANCEL_LABEL));
  if (home && !home.lines.some((l) => l.term === TOTAL_LABEL)) out.push('the cancellation line is not in the group with the total');
  return out;
}

describe('NEW-17: the cancellation term is a line of the price group and reads the glossary wording (I4)', () => {
  for (const mode of MODES) {
    it(`${mode}: every room, English`, async () => {
      const pages = await reviewPages(mode, realSpec);
      expect(typeof pages, `${mode}: ${String(pages)}`).not.toBe('string');
      for (const room of site.rooms.rooms) {
        const expected = locked[room.cancellation]?.en as string;
        expect(expected, `${room.id} has a locked term`).toBeTypeOf('string');
        expect(problems(groupsOf(pages as ScreenPlan[], room.id, 'en-IN', site.glossary), expected), `${mode} ${room.id}`).toEqual([]);
      }
    });

    it(`${mode}: the review is refused if the spec leaves the cancellation line out (I8)`, async () => {
      const r = await reviewPages(mode, withoutCancellation);
      expect(typeof r, `${mode} must be refused, not shown`).toBe('string');
      expect(String(r)).toMatch(/cancellation/iu);
    });
  }

  // B13-F10 (closed by B6): content.md 10A says the Hindi locked terms come from the glossary's Hindi column. The real backend
  // answers `cancellationTerm` with the English TEXT (pinned by sites/hotel/test/backend.test.js:167), so the render path maps
  // an exact glossary English wording back to its id (values.ts lockedTermOf). Before that a Hindi review said the term in English.
  it('Hindi: the review reads the glossary Hindi wording for every room (B13-F10)', async () => {
    const pages = (await reviewPages('large-simple', realSpec)) as ScreenPlan[];
    for (const room of site.rooms.rooms) {
      const shown = groupsOf(pages, room.id, 'hi-IN', site.glossary).flatMap((g) => g.lines).find((l) => l.term === CANCEL_LABEL)?.value;
      expect(shown, room.id).toBe(locked[room.cancellation]?.hi);
    }
  });

  it('a locked-term id shown from a data field reads the glossary text in every locale (property)', () => {
    const keys = Object.keys(site.glossary.locked);
    fc.assert(
      fc.property(fc.constantFrom(...keys), fc.constantFrom('en-IN', 'hi-IN'), (key, locale) => {
        const wanted = locked[key]?.[locale.startsWith('hi') ? 'hi' : 'en'];
        expect(displayed(key, locale), `${key} ${locale}`).toBe(wanted);
      }),
      { numRuns: 60 },
    );
  });

  // F10 (B6): the backend answers a term's exact English wording; a Hindi screen maps it back to the id and shows the Hindi column.
  it('the exact English wording reads the locale column; wording that is only close is shown as written (no fuzzy match)', () => {
    const entries = Object.entries(site.glossary.locked);
    fc.assert(
      fc.property(fc.constantFrom(...entries), fc.constantFrom('en-IN', 'hi-IN'), fc.constantFrom('upper', 'trail', 'lead', 'drop-last-word', 'swap-digit'), ([, words], locale, how) => {
        const wanted = locale.startsWith('hi') ? words.hi : words.en;
        expect(displayed(words.en, locale), `exact, ${locale}`).toBe(wanted);
        const near = {
          upper: words.en.toUpperCase(),
          trail: `${words.en} `,
          lead: ` ${words.en}`,
          'drop-last-word': words.en.split(' ').slice(0, -1).join(' '),
          'swap-digit': words.en.replace(/\d+/u, (d) => String(Number(d) + 1)),
        }[how];
        fc.pre(near !== words.en && near.trim() !== '');
        expect(displayed(near, locale), `${how} stays as written`).toBe(near);
      }),
      { numRuns: 100 },
    );
  });

  it('negative: the comparison catches wording that is one word off', () => {
    const groups: Group[] = [
      { lines: [{ term: TOTAL_LABEL, value: '₹1' }, { term: CANCEL_LABEL, value: 'Free cancellation until 24 hours before arrival' }] },
      { lines: [] },
      { lines: [] },
    ];
    expect(problems(groups, 'Free cancellation until 48 hours before arrival').join(';')).toMatch(/glossary says/);
  });
});

/** The text a locked-term id in a data field is shown as: the render path's own conversion (values.ts). */
const displayed = (key: string, locale: string): string =>
  displayOf(key, 'cancellationTerm', { locale, glossary: site.glossary, currencyOf: () => undefined, word: (k) => k });
