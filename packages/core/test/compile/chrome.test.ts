// Screen chrome (compile/render/chrome.ts, compile/progress.ts): "Step n of m" (A-042), Undo (A-081), the Help
// footer with "Ask someone I trust" (A-083, WCAG 3.2.6). The tree is data, so all of it is tested without a DOM.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { stepProgress } from '../../src/compile/progress';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile, FlowGraph, FlowStep, JsonValue, StepId } from '../../src/types';
import { glossary } from '../text/glossary';
import { hotelGraph } from '../flow/hotel';
import { node, planOf } from './fixtures';

const file = {
  meta: { locale: 'en-IN', version: 1 },
  'review.title': { text: 'Check your booking', noModel: true },
  'review.room': { text: 'Room', noModel: true },
  'review.total': { text: 'Total', noModel: true },
  'review.name': { text: 'Name', noModel: true },
  'review.group.stay': { text: 'Your stay', noModel: true },
  'action.undo.label': { text: 'Undo', boundTo: 'release_hold', noModel: true },
  'action.other.label': { text: 'Other', boundTo: 'other' },
  'screen.part': { text: 'Part ⟦N1⟧ of ⟦N2⟧', params: ['page', 'count'] },
  'screen.progress': { text: 'Step ⟦N1⟧ of ⟦N2⟧', params: ['n', 'm'] },
  'help.label': { text: 'Help' },
  'help.text': { text: 'Not sure? Ask someone you trust.' },
  'trust.button': { text: 'Ask someone I trust' },
  'trust.intro': { text: 'I would like your help with this:' },
  'trust.copy': { text: 'Copy' },
  'trust.area': { text: 'Summary' },
  'trust.copied': { text: 'Copied.' },
  'peer.join.field': { text: ': ' },
  'value.yes': { text: 'Yes' },
  'value.no': { text: 'No' },
  'value.none': { text: 'Not stated' },
} as unknown as CopyTableFile;
const built = buildCopyTable(file);
if (!built.ok) throw new Error('fixture table must build');

function envWith(over: Partial<RenderEnv>, data: Record<string, JsonValue> = {}, vault: Record<string, string> = {}): RenderEnv {
  const store = createDataStore();
  for (const [k, v] of Object.entries(data)) store.put(k as never, v);
  return {
    copy: built.ok ? built.table : (undefined as never),
    glossary,
    locale: 'en-IN',
    data: store,
    currencyOf: (leaf) => (leaf === 'total' ? 'INR' : undefined),
    vault: { reveal: (k) => vault[k] },
    ...over,
  };
}

const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const tags = (t: Tree, tag: string): Tree[] => all(t).filter((x) => x.tag === tag);
const h1 = node({ c: 'ss-heading', level: 1, text: 'review.title' });
const reviewNode = node({
  c: 'ss-review',
  groups: [
    { id: 'stay', lines: [
      { term: 'review.room', value: '$data.q.room' },
      { term: 'review.total', value: '$data.q.total', kind: 'total' },
      { term: 'review.name', value: '$vault.guestName' },
    ] },
  ],
});
const draw = (env: RenderEnv, plan = planOf([h1, reviewNode])): Tree => {
  const r = renderPlan(plan, env);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
};
const DATA = { q: { room: 'Garden room', total: 9000 } };

describe('stepProgress: Step n of m from the flow graph', () => {
  it('counts the screens of the hotel flow and gives none to a step with no screen or to the result', () => {
    const g = hotelGraph();
    const screens = ['dates', 'nights', 'guests', 'choose_room', 'room_details', 'guest_details', 'review'];
    screens.forEach((s, i) => expect(stepProgress(g, s as StepId), s).toEqual({ n: i + 1, m: screens.length }));
    for (const none of ['search', 'policies', 'hold', 'quote', 'commit', 'result', 'nope']) expect(stepProgress(g, none as StepId), none).toBeNull();
  });

  const KINDS = ['collect', 'read', 'choose', 'info', 'write', 'review', 'irreversible'] as const;
  const graphOf = (kinds: readonly (typeof KINDS[number])[]): FlowGraph => {
    const steps = kinds.map((kind, i) => ({ id: `s${i}`, kind, next: i + 1 < kinds.length ? `s${i + 1}` : 'end' })) as unknown as FlowStep[];
    return { version: 1, flow: 'f', title_key: 'f.title' as never, steps: [...steps, { id: 'end', kind: 'result' } as FlowStep] };
  };

  it('numbers the counted screens 1..m in order, whatever the mix of steps (positive property)', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...KINDS), { minLength: 1, maxLength: 14 }), (kinds) => {
        const g = graphOf(kinds);
        const counted = kinds.flatMap((k, i) => (['collect', 'choose', 'info', 'review'].includes(k) ? [`s${i}`] : []));
        return counted.every((id, i) => {
          const p = stepProgress(g, id as StepId);
          return p !== null && p.n === i + 1 && p.m === counted.length;
        });
      }),
    );
  });

  it('never numbers a read, a write, an irreversible step or the result (negative property)', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...KINDS), { minLength: 1, maxLength: 14 }), (kinds) => {
        const g = graphOf(kinds);
        const hidden = kinds.flatMap((k, i) => (['read', 'write', 'irreversible'].includes(k) ? [`s${i}`] : []));
        return [...hidden, 'end'].every((id) => stepProgress(g, id as StepId) === null);
      }),
    );
  });

  it('stops on a graph that loops back instead of running for ever', () => {
    const g = hotelGraph();
    const loop = { ...g, steps: g.steps.map((s) => (s.id === 'review' ? { ...s, next: 'dates' } : s)) } as FlowGraph;
    expect(stepProgress(loop, 'review' as StepId)).toEqual({ n: 7, m: 7 });
  });
});

describe('chrome: nothing without it, the words with it', () => {
  it('adds nothing when the shell gives no chrome', () => {
    const vault = { guestName: 'Asha' };
    expect(JSON.stringify(draw(envWith({}, DATA, vault)))).toBe(JSON.stringify(draw(envWith({ chrome: {} }, DATA, vault))));
    expect(['ss-progress', 'ss-undo', 'ss-help', 'ss-trust'].flatMap((t) => tags(draw(envWith({}, DATA, vault)), t))).toEqual([]);
  });

  it('puts "Step n of m" in words right after the h1, before the part line', () => {
    const plan = planOf([h1, reviewNode], { page: { index: 0, count: 2 } });
    const tree = draw(envWith({ chrome: { progress: { n: 2, m: 7 } } }, DATA, { guestName: 'Asha' }), plan);
    const kids = (tree.children ?? []).map((c) => c.tag);
    expect(kids.slice(0, 3)).toEqual(['ss-heading', 'ss-progress', 'ss-text-block']);
    expect(tags(tree, 'ss-progress')[0]?.attrs).toMatchObject({ text: 'Step 2 of 7', 'data-ss-n': '2', 'data-ss-m': '7' });
  });

  it('puts Undo and then the Help footer last, after the one live region', () => {
    const tree = draw(envWith({ chrome: { undo: { label: 'action.undo.label' as never, action: 'release_hold' }, help: true } }, DATA, { guestName: 'Asha' }));
    expect((tree.children ?? []).slice(-3).map((c) => c.tag)).toEqual(['ss-status', 'ss-undo', 'ss-help']);
    expect(tags(tree, 'ss-undo')[0]?.attrs).toEqual({ label: 'Undo', action: 'release_hold' });
    expect(tags(tree, 'ss-status')).toHaveLength(1);
  });

  it('draws no Undo when its label belongs to another action (I7 for chrome)', () => {
    const r = renderPlan(planOf([h1]), envWith({ chrome: { undo: { label: 'action.other.label' as never, action: 'release_hold' } } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.detail)).toEqual(['undo label belongs to a different action']);
  });
});

describe('Ask someone I trust: what is in the summary (S-53, R6)', () => {
  const summaryOf = (tree: Tree): string => String(tags(tree, 'ss-trust')[0]?.props?.['summary']);

  it('holds the title and the review lines in the words on the screen, without any vault line', () => {
    const tree = draw(envWith({ chrome: { help: true } }, DATA, { guestName: 'Asha Verma' }));
    expect(summaryOf(tree).split('\n')).toEqual(['I would like your help with this:', 'Check your booking', 'Room: Garden room', 'Total: ₹9,000']);
    expect(tags(tree, 'ss-help')[0]?.attrs).toEqual({ label: 'Help', text: 'Not sure? Ask someone you trust.' });
    expect(tags(tree, 'ss-trust')[0]?.attrs).toMatchObject({ label: 'Ask someone I trust', 'copy-label': 'Copy', copied: 'Copied.' });
  });

  it('never carries a personal value, whatever it is (negative property)', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{5,20}$/), (secret) => {
        fc.pre(!/Garden|Check|Room|Total|Step|help|trust|Help/i.test(secret));
        const tree = draw(envWith({ chrome: { help: true } }, DATA, { guestName: secret }));
        return !JSON.stringify(tree.children?.filter((c) => c.tag === 'ss-help')).includes(secret);
      }),
      { numRuns: 100 },
    );
  });

  it('is on every screen when asked for: the same footer for a plan with no review', () => {
    const tree = draw(envWith({ chrome: { help: true } }), planOf([h1]));
    expect(summaryOf(tree).split('\n')).toEqual(['I would like your help with this:', 'Check your booking']);
    expect((tree.children ?? []).at(-1)?.tag).toBe('ss-help');
  });
});
