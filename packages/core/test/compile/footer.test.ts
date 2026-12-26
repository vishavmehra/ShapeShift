// The footer of a shaped screen is the same on every screen (WCAG 3.2.3 and 3.2.6; design-doc §19: Back, Help,
// More details, Repeat). Back is in the plan of every screen but the first and the result, in every mode; Help is
// the last thing the shell adds, after the one status and Undo, whatever the plan holds. "Repeat" belongs to the
// speech control (ss-speak-toggle), which the shell puts in the same footer when speech is on.
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { loadSiteSpec } from '../../src/flow/site-spec';
import { buildStepSpec } from '../../src/flow/step-spec';
import { solve } from '../../src/layout/solver';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyKey, CopyTableFile, PresetId, ScreenNode, ScreenPlan } from '../../src/types';
import { engineCopy, hotelCopy } from '../flow/copy-tables';
import { hotelActions, hotelGraph } from '../flow/hotel';
import { derivedFor } from '../layout/fixtures';
import { LIVE_CATALOG } from '../layout/screen-fixtures';
import { glossary } from '../text/glossary';
import { node, planOf } from './fixtures';

const specJson: unknown = JSON.parse(readFileSync(new URL('../../../../sites/hotel/shapeshift-spec.json', import.meta.url), 'utf8'));
const effects = new Map(hotelActions.map((a) => [a.name, a.effect] as const));
const built = buildCopyTable({ ...engineCopy, ...hotelCopy } as unknown as CopyTableFile, { effects });
if (!built.ok) throw new Error(`hotel copy must build: ${built.errors.map((e) => e.detail).join('; ')}`);
const hasCopy = (k: CopyKey): boolean => built.table.entries.has(k);

const graph = hotelGraph();
const loaded = loadSiteSpec(specJson, { graph, actions: hotelActions, hasCopy });
if (!loaded.ok) throw new Error(loaded.errors.map((e) => e.detail).join('; '));
const FIRST = graph.steps[0]?.id;
const SCREEN_KINDS = new Set(['collect', 'choose', 'review', 'info', 'result']);
const MODES: readonly PresetId[] = ['lean', 'large-simple', 'one-step'] as unknown as PresetId[];

const plansOf = (stepId: string, preset: PresetId): readonly ScreenPlan[] => {
  const step = buildStepSpec(stepId as never, { graph, actions: hotelActions, copy: loaded.spec, hasCopy });
  if (!step.ok) throw new Error(`${stepId}: ${step.errors.map((e) => e.detail).join('; ')}`);
  const solved = solve({ step: step.spec, derived: derivedFor(preset, 200), catalog: LIVE_CATALOG, viewportHeightPx: 800 });
  if (!solved.ok) throw new Error(`${stepId} ${preset}: ${solved.reason}`);
  return solved.value.plans;
};
const hasBack = (p: ScreenPlan): boolean => p.nodes.some((n) => n.c === 'ss-button' && n.bind?.action === '$flow.back');

describe('Back is on every shaped screen but the first and the result, in every mode', () => {
  const steps = graph.steps.filter((s) => SCREEN_KINDS.has(s.kind));
  it('covers the screens of the hotel flow', () => {
    expect(steps.length).toBeGreaterThanOrEqual(7);
  });

  for (const preset of MODES) {
    it(`${String(preset)}: every page of every screen step carries Back, except the first step and the result`, () => {
      for (const s of steps) {
        const wants = s.id !== FIRST && s.kind !== 'result';
        for (const plan of plansOf(s.id, preset)) expect({ step: s.id, back: hasBack(plan) }).toEqual({ step: s.id, back: wants });
      }
    });
  }
});

describe('the shell footer comes last, in the same order, on any screen (property)', () => {
  const copy = buildCopyTable({
    ...engineCopy,
    'step.title': { text: 'Your stay' },
    'step.note': { text: 'A note' },
    'step.more': { text: '⟦N1⟧ more details', params: ['count'] },
    'action.undo.label': { text: 'Undo', boundTo: 'release_hold', noModel: true },
  } as unknown as CopyTableFile);
  if (!copy.ok) throw new Error('fixture table must build');
  const env = (chrome: RenderEnv['chrome']): RenderEnv => ({
    copy: copy.table, glossary, locale: 'en-IN', data: createDataStore(), currencyOf: () => undefined, ...(chrome === undefined ? {} : { chrome }),
  });
  const h1 = node({ c: 'ss-heading', level: 1, text: 'step.title' });
  const extras = fc.array(fc.constantFrom<ScreenNode>(node({ c: 'ss-text-block', text: 'step.note' }), node({ c: 'ss-button', label: 'action.undo.label', bind: { action: '$flow.back' } })), { maxLength: 5 });
  const chromeArb = fc.record({ undo: fc.boolean(), progress: fc.boolean() }).map((o): NonNullable<RenderEnv['chrome']> => ({
    help: true,
    ...(o.progress ? { progress: { n: 2, m: 7 } } : {}),
    ...(o.undo ? { undo: { label: 'action.undo.label' as CopyKey, action: 'release_hold' } } : {}),
  }));

  it('Help is last, preceded by Undo when it is offered, preceded by the one status', () => {
    fc.assert(
      fc.property(extras, chromeArb, (nodes, chrome) => {
        const r = renderPlan(planOf([h1, ...nodes]), env(chrome));
        if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
        const tags = (r.value.children ?? []).map((c: Tree) => c.tag);
        const tail = chrome.undo === undefined ? ['ss-status', 'ss-help'] : ['ss-status', 'ss-undo', 'ss-help'];
        expect(tags.slice(-tail.length)).toEqual(tail);
        expect(tags.filter((t) => t === 'ss-help')).toHaveLength(1);
      }),
    );
  });

  it('without the shell chrome there is no Help (negative): the plan alone never draws the footer', () => {
    const r = renderPlan(planOf([h1]), env(undefined));
    expect(r.ok && (r.value.children ?? []).some((c) => c.tag === 'ss-help')).toBe(false);
  });
});
