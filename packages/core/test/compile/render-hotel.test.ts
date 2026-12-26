// D-99 on the real thing: the hotel's own site spec, flow and contracts give the room_details plan,
// the real copy tables give the words, and data shaped by the real get_room_details contract is
// drawn. A boolean, a "not stated" and a list of strings must read as words, never as JavaScript.
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { loadSiteSpec } from '../../src/flow/site-spec';
import { buildStepSpec } from '../../src/flow/step-spec';
import { solve } from '../../src/layout/solver';
import { buildCopyTable } from '../../src/text/tables';
import type { ActionContract, CopyKey, CopyTableFile, JsonValue, ScreenPlan } from '../../src/types';
import { engineCopy, hotelCopy } from '../flow/copy-tables';
import { hotelActions, hotelGraph } from '../flow/hotel';
import { derivedFor } from '../layout/fixtures';
import { LIVE_CATALOG } from '../layout/screen-fixtures';
import { glossary } from '../text/glossary';

const specJson: unknown = JSON.parse(readFileSync(new URL('../../../../sites/hotel/shapeshift-spec.json', import.meta.url), 'utf8'));
const effects = new Map(hotelActions.map((a) => [a.name, a.effect] as const));
const built = buildCopyTable({ ...engineCopy, ...hotelCopy } as unknown as CopyTableFile, { effects });
if (!built.ok) throw new Error(`hotel copy must build: ${built.errors.map((e) => e.detail).join('; ')}`);
const { table } = built;
const hasCopy = (k: CopyKey): boolean => table.entries.has(k);

const details = hotelActions.find((a) => a.name === 'get_room_details') as ActionContract;
// "x-ss-kind" marks a price in the real contracts; Ajv needs to be told it is a known annotation.
const legal = new Ajv2020({ strict: true, allErrors: true }).addKeyword('x-ss-kind').compile(details.outputSchema as object);

/** The real room_details plan for one mode (large-simple): spec to StepSpec to solver. */
function roomDetailsPlans(): readonly ScreenPlan[] {
  const loaded = loadSiteSpec(specJson, { graph: hotelGraph(), actions: hotelActions, hasCopy });
  if (!loaded.ok) throw new Error(loaded.errors.map((e) => e.detail).join('; '));
  const step = buildStepSpec('room_details', { graph: hotelGraph(), actions: hotelActions, copy: loaded.spec, hasCopy });
  if (!step.ok) throw new Error(step.errors.map((e) => e.detail).join('; '));
  const solved = solve({ step: step.spec, derived: derivedFor('large-simple', 200), catalog: LIVE_CATALOG, viewportHeightPx: 800 });
  if (!solved.ok) throw new Error(`solve: ${solved.reason}`);
  return solved.value.plans;
}

const ROOM = { id: 'garden', name: 'Garden room', floor: 0, stepFree: true, shower: 'Roll-in', breakfast: 'Included', cancellationTerm: 'T.nonRefundable', cleaningFee: 600, accessibility: ['Wide door', 'Grab rails'] };

function envFor(fields: Record<string, JsonValue>): RenderEnv {
  const store = createDataStore();
  store.put('get_room_details' as never, fields);
  return { copy: table, glossary, locale: 'en-IN', data: store, currencyOf: (leaf) => (leaf === 'cleaningFee' ? 'INR' : undefined) };
}
const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const blocks = (t: Tree): string[] => all(t).filter((x) => x.tag === 'ss-text-block').map((x) => x.attrs['text'] ?? '');
const draw = (fields: Record<string, JsonValue>): Tree => {
  const plans = roomDetailsPlans();
  expect(plans).toHaveLength(1);
  const r = renderPlan(plans[0] as ScreenPlan, envFor(fields));
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
};
const LEAK = /\b(true|false|undefined|null|NaN)\b|\[object/;

describe('room_details from the real hotel spec, flow, contracts and copy', () => {
  it('the test data is what the real contract allows, and the real plan binds the two fields D-99 is about', () => {
    expect(legal(ROOM)).toBe(true);
    expect(legal({ ...ROOM, stepFree: null, shower: null })).toBe(true); // null = not stated
    expect(legal({ ...ROOM, stepFree: 'yes' })).toBe(false);
    const nodes = roomDetailsPlans().flatMap((p) => p.nodes);
    expect(nodes.some((n) => n.c === 'ss-text-block' && n.text === '$data.get_room_details.stepFree')).toBe(true);
    expect(roomDetailsPlans().flatMap((p) => p.moreDetails)).toEqual([{ path: 'get_room_details.accessibility', term: 'step.details.accessibility' }]);
  });

  it('step-free true and false read Yes and No, with the accessibility list counted and listed under More details', () => {
    const yes = draw(ROOM);
    expect(blocks(yes)).toContain('Yes');
    const more = all(yes).find((t) => t.tag === 'ss-more-details');
    expect(more?.attrs['count']).toBe('2');
    // D-98: the list is one review group of term and value lines, so a reader hears what each line is.
    const lines = (more?.children?.[0]?.props?.['groups'] as { lines: { term: string; value: string }[] }[] | undefined)?.[0]?.lines;
    expect(lines).toEqual([{ term: 'Accessibility', value: 'Wide door' }, { term: 'Accessibility', value: 'Grab rails' }]);
    expect(blocks(draw({ ...ROOM, stepFree: false }))).toContain('No');
  });

  it('not stated (null, or missing) reads "Not stated", and an empty list adds no More details', () => {
    for (const fields of [{ ...ROOM, stepFree: null, shower: null }, { id: 'garden', name: 'Garden room', floor: 0, breakfast: 'Included', cancellationTerm: 'T.nonRefundable', cleaningFee: 600 }]) {
      const tree = draw(fields as Record<string, JsonValue>);
      expect(blocks(tree).filter((b) => b === 'Not stated')).toHaveLength(2); // stepFree and shower
    }
    expect(all(draw({ ...ROOM, accessibility: [] })).some((t) => t.tag === 'ss-more-details')).toBe(false);
  });

  it('nothing on the screen reads true, false, undefined, null or [object, whatever the data', () => {
    const shapes = [ROOM, { ...ROOM, stepFree: false }, { ...ROOM, stepFree: null, shower: null, accessibility: [] }, { ...ROOM, accessibility: ['Ramp'] }];
    for (const fields of shapes) {
      const tree = draw(fields);
      const strings = all(tree).flatMap((t) => [...Object.values(t.attrs), ...JSON.stringify(t.props ?? {}).match(/"[^"]*"/g) ?? []]);
      expect(strings.filter((s) => LEAK.test(s))).toEqual([]);
    }
  });

  it('a shape the contract does not allow fails the render and names the field', () => {
    const r = renderPlan(roomDetailsPlans()[0] as ScreenPlan, envFor({ ...ROOM, stepFree: { yes: true } }));
    expect(r.ok ? [] : r.errors.map((e) => e.detail)).toEqual(['nothing to show at stepFree']);
  });
});
