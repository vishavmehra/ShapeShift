// A field's label and hint take the node's `params` like every other text on the node (B11): a copy key
// with a token in it must show the value, never an empty token or a render fault. Found by B11 in
// compile/render/nodes.ts, where `label` and `hint` were resolved without the node's params.
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile, ScreenNode } from '../../src/types';
import { glossary } from '../text/glossary';
import { node, planOf } from './fixtures';

const file = {
  meta: { locale: 'en-IN', version: 1 },
  'step.title': { text: 'Your stay' },
  'field.nights.label': { text: 'Nights, up to ⟦N1⟧', params: ['maxNights'] },
  'field.nights.hint': { text: 'You can stay up to ⟦N1⟧ nights', params: ['maxNights'] },
  'field.legend': { text: 'Room for ⟦N1⟧ guests', params: ['guests'] },
  'field.plain': { text: 'Your name' },
} as unknown as CopyTableFile;
const built = buildCopyTable(file);
if (!built.ok) throw new Error('fixture table must build');

const h1 = node({ c: 'ss-heading', level: 1, text: 'step.title' });
const env = (): RenderEnv => {
  const data = createDataStore();
  data.put('quote' as never, { maxNights: 14, guests: 2 });
  return { copy: built.ok ? built.table : (undefined as never), glossary, locale: 'en-IN', data, currencyOf: () => undefined };
};
const draw = (n: ScreenNode): Tree => {
  const r = renderPlan(planOf([h1, n]), env());
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
};
const field = (t: Tree, tag: string): Tree | undefined => (t.children ?? []).find((c) => c.tag === tag);

describe('render: label and hint use the node params', () => {
  it('fills a token in a stepper label and hint from the node params', () => {
    const tree = draw(
      node({
        c: 'ss-stepper', label: 'field.nights.label', hint: 'field.nights.hint', bind: { field: 'nights' },
        params: { N1: '$data.quote.maxNights' }, min: 1, max: 14, required: true,
      }),
    );
    expect(field(tree, 'ss-stepper')?.attrs).toMatchObject({ label: 'Nights, up to 14', hint: 'You can stay up to 14 nights' });
  });

  it('fills a token in a text field label, and leaves a key with no token as it was', () => {
    const tree = draw(node({ c: 'ss-text', label: 'field.nights.label', bind: { field: 'name' }, params: { N1: '$data.quote.maxNights' } }));
    expect(field(tree, 'ss-text')?.attrs['label']).toBe('Nights, up to 14');
    const plain = draw(node({ c: 'ss-text', label: 'field.plain', bind: { field: 'name' } }));
    expect(field(plain, 'ss-text')?.attrs['label']).toBe('Your name');
  });

  it('fills a token in a choice list legend', () => {
    const tree = draw(
      node({
        c: 'ss-choice-list', legend: 'field.legend', bind: { field: 'room' }, params: { N1: '$data.quote.guests' },
        options: [{ value: 'a', label: 'field.plain' }],
      }),
    );
    expect(field(tree, 'ss-choice-list')?.attrs['legend']).toBe('Room for 2 guests');
  });
});
