// B5's renderer needs (TD-45), proven on the Tree: a hidden read-aloud button after each text block, the
// original-copy mark when a model wording was refused, and the spoken "Part n of m" line.
import { describe, expect, it } from 'vitest';
import { renderPlan, spokenSourceFor } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { planUtterances } from '../../src/output/plan-text';
import { buildCopyTable } from '../../src/text/tables';
import { wrapModelText } from '../../src/text/model-text';
import type { CopyKey, CopyTableFile, ScreenNode } from '../../src/types';
import { glossary } from '../text/glossary';
import { node, planOf } from './fixtures';

const file = {
  meta: { locale: 'en-IN', version: 1 },
  'step.title': { text: 'Your stay' },
  'step.intro': { text: 'Rooms are held for ⟦N1⟧ minutes', params: ['minutes'] },
  'step.note': { text: 'Breakfast is included' },
  'screen.part': { text: 'Part ⟦N1⟧ of ⟦N2⟧', params: ['page', 'count'] },
  'speech.toggle': { text: 'Read aloud' },
} as unknown as CopyTableFile;
const built = buildCopyTable(file);
if (!built.ok) throw new Error('fixture table must build');
const withoutKey = (() => {
  const rest = Object.fromEntries(Object.entries(file).filter(([k]) => k !== 'speech.toggle'));
  const r = buildCopyTable(rest as unknown as CopyTableFile);
  if (!r.ok) throw new Error('table without the key must build');
  return r.table;
})();

const h1 = node({ c: 'ss-heading', level: 1, text: 'step.title' });
const intro = node({ c: 'ss-text-block', text: 'step.intro', params: { N1: '$data.quote.minutes' } });
const note = node({ c: 'ss-text-block', text: 'step.note' });
const lines = node({ c: 'ss-text-block', text: '$data.quote.notes' });

function envFor(over: Partial<RenderEnv> = {}): RenderEnv {
  const data = createDataStore();
  data.put('quote' as never, { minutes: 10, notes: ['First note', 'Second note'] });
  return { copy: built.ok ? built.table : (undefined as never), glossary, locale: 'en-IN', data, currencyOf: () => undefined, ...over };
}
const draw = (nodes: ScreenNode[], env: RenderEnv, page?: { index: number; count: number }): Tree => {
  const r = renderPlan(planOf(nodes, page === undefined ? {} : { page }), env);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
};
const kids = (t: Tree): readonly Tree[] => t.children ?? [];
const kinds = (t: Tree): string[] => kids(t).map((c) => (c.tag === 'ss-button' && 'data-ss-read-block' in c.attrs ? 'read' : c.tag));

describe('a hidden read-aloud button follows each text block', () => {
  it('after the block, labelled from the catalog copy, hidden until the speech code shows it', () => {
    const tree = draw([h1, intro, note], envFor());
    expect(kinds(tree)).toEqual(['ss-heading', 'ss-text-block', 'read', 'ss-text-block', 'read', 'ss-status']);
    const button = kids(tree)[2] as Tree;
    expect(button.attrs).toMatchObject({ label: 'Read aloud', variant: 'secondary', 'data-ss-read-block': '', hidden: '' });
    expect(button.attrs['data-ss-action']).toBeUndefined();
  });

  it('is one per line of a bound list, each right after its own block', () => {
    const tree = draw([h1, lines], envFor());
    expect(kinds(tree)).toEqual(['ss-heading', 'ss-text-block', 'read', 'ss-text-block', 'read', 'ss-status']);
    expect(kids(tree).filter((c) => c.tag === 'ss-text-block').map((c) => c.attrs['text'])).toEqual(['First note', 'Second note']);
  });

  it('draws none for the "Part n of m" line, and none when the table has no key to name it', () => {
    const paged = draw([h1], envFor(), { index: 1, count: 3 });
    expect(kinds(paged)).toEqual(['ss-heading', 'ss-text-block', 'ss-status']);
    expect(kids(paged)[1]?.attrs['data-ss-part']).toBe('');
    expect(kinds(draw([h1, note], envFor({ copy: withoutKey })))).toEqual(['ss-heading', 'ss-text-block', 'ss-status']);
  });
});

describe('the original copy is marked when a model wording was refused', () => {
  const offer = (text: string) => (key: CopyKey) => (key === ('step.note' as CopyKey) ? wrapModelText(text) : undefined);
  const note0 = (tree: Tree): Tree => kids(tree).find((c) => c.tag === 'ss-text-block') as Tree;

  it('marks the block, and keeps the original words, when the wording fails the fidelity check', () => {
    // A wording with a token the copy does not have fails; so does an empty one.
    const tree = draw([h1, note], envFor({ model: offer('Breakfast costs ⟦N1⟧ extra') }));
    expect(note0(tree).attrs).toMatchObject({ text: 'Breakfast is included', 'data-ss-original': '' });
  });

  it('does not mark a block whose accepted wording is shown, or one with no wording offered', () => {
    const accepted = draw([h1, note], envFor({ model: offer('Breakfast comes with the room') }));
    expect(note0(accepted).attrs['data-ss-original']).toBeUndefined();
    expect(note0(accepted).attrs['text']).toBe('Breakfast comes with the room');
    const none = draw([h1, note], envFor());
    expect(note0(none).attrs['data-ss-original']).toBeUndefined();
  });

  it('never marks a bound value: it has no original copy to fall back to', () => {
    const tree = draw([h1, lines], envFor({ model: () => wrapModelText('anything') }));
    expect(kids(tree).filter((c) => c.tag === 'ss-text-block').some((c) => 'data-ss-original' in c.attrs)).toBe(false);
  });
});

describe('the spoken source passes `extra` through, so the part line is spoken', () => {
  it('speaks "Part 2 of 3" after the heading, and the same words the screen shows', () => {
    const plan = planOf([h1, intro, note], { page: { index: 1, count: 3 } });
    const said = planUtterances(plan, spokenSourceFor(envFor()));
    expect(said).toEqual(['Your stay', 'Part 2 of 3', 'Rooms are held for 10 minutes', 'Breakfast is included']);
  });

  it('skips a line that does not resolve, and never throws', () => {
    const plan = planOf([h1, node({ c: 'ss-text-block', text: 'step.missing' })]);
    expect(planUtterances(plan, spokenSourceFor(envFor()))).toEqual(['Your stay']);
  });
});
