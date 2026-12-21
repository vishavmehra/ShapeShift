// FlowStep to StepSpec adapter (D-50 reference viewport is the caller's business: it is a SolveInput field).
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SPEC_KEYS, buildStepSpec } from '../../src/flow/step-spec';
import type { SpecCopy, StepSpecContext, StepSpecResult } from '../../src/flow/step-spec';
import { solve } from '../../src/layout/solver';
import type { ActionContract, CollectField, CopyKey, FlowGraph, PlanParams, StepId } from '../../src/types';
import { FULL_CATALOG, derivedFor } from '../layout/fixtures';
import { hotelActions, hotelGraph } from './hotel';

const key = (s: string): CopyKey => s as CopyKey;
const hotelCopy = JSON.parse(readFileSync(new URL('../../../../sites/hotel/copy/en.json', import.meta.url), 'utf8')) as Record<string, unknown>;
const engineCopy = JSON.parse(readFileSync(new URL('../../src/copy/en.json', import.meta.url), 'utf8')) as Record<string, unknown>;
// The three generic keys (action.continue.label, action.next.label, action.choose.label) are not in
// any copy table yet; the report lists them. Everything else must exist in the real tables.
const GENERIC = new Set<string>(Object.values(SPEC_KEYS));
const hasCopy = (k: CopyKey): boolean => GENERIC.has(k) || k in hotelCopy || k in engineCopy;

const HOTEL_COPY: SpecCopy = {
  labels: { guestName: key('step.name.title'), guestEmail: key('step.email.title') },
  submit: { guests: key('step.search.button') },
  titleParams: { choose_room: { N1: '$data.search_rooms.count' } as PlanParams },
  choices: { room: { lines: [key('step.room.card.price')], more: key('step.room.more'), n: 4 } },
};
const hotelCtx = (over: Partial<StepSpecContext> = {}): StepSpecContext => ({ graph: hotelGraph(), actions: hotelActions, copy: HOTEL_COPY, hasCopy, ...over });

function specOf(id: StepId, ctx = hotelCtx()): Extract<StepSpecResult, { ok: true }> {
  const r = buildStepSpec(id, ctx);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r;
}

describe('hotel steps', () => {
  it('dates: one date field labelled by the step title', () => {
    const { spec, vault } = specOf('dates');
    expect(spec).toMatchObject({
      step: 'dates',
      title: 'step.dates.title',
      fields: [{ name: 'checkIn', kind: 'date', label: 'step.dates.title', required: true }],
      submit: { label: SPEC_KEYS.continue, action: '$flow.continue' },
      advance: { label: SPEC_KEYS.next, action: '$flow.next' },
    });
    expect(vault).toEqual([]);
  });

  it('nights and guests: numbers with the schema bounds; the last collect step submits as "show rooms"', () => {
    expect(specOf('nights').spec.fields[0]).toMatchObject({ kind: 'number', min: 1, max: 14, required: true });
    const guests = specOf('guests').spec;
    expect(guests.fields[0]).toMatchObject({ kind: 'number', min: 1, max: 6 });
    expect(guests.submit.label).toBe('step.search.button');
  });

  it('guest_details: two vault fields, text inputs with email type and autocomplete, both marked vault', () => {
    const { spec, vault } = specOf('guest_details');
    expect(spec.fields).toMatchObject([
      { name: 'guestName', kind: 'text', label: 'step.name.title', inputType: 'text', autocomplete: 'name', required: true },
      { name: 'guestEmail', kind: 'text', label: 'step.email.title', inputType: 'email', autocomplete: 'email', required: true },
    ]);
    expect(vault).toEqual(['guestName', 'guestEmail']);
  });

  it('choose_room: a choice field fed from the search output', () => {
    const { spec } = specOf('choose_room');
    expect(spec.title).toBe('step.room.title');
    expect(spec.titleParams).toEqual({ N1: '$data.search_rooms.count' });
    expect(spec.fields).toHaveLength(1);
    expect(spec.fields[0]).toMatchObject({
      name: 'room',
      kind: 'choice',
      action: '$flow.choose',
      choice: {
        itemsFrom: '$data.search_rooms.rooms',
        card: { title: '$item.name', lines: ['step.room.card.price'], button: SPEC_KEYS.choose },
        row: { value: '$item.id', label: '$item.name' },
        n: 4,
        more: 'step.room.more',
      },
    });
  });

  it('every form step solves: the solver accepts what the adapter builds (viewport is the caller\'s: 844)', () => {
    const graph = hotelGraph();
    const ids = graph.steps.filter((s) => s.kind === 'collect' || s.kind === 'choose').map((s) => s.id);
    expect(ids).toEqual(['dates', 'nights', 'guests', 'choose_room', 'guest_details']);
    for (const id of ids) {
      const { spec } = specOf(id);
      const solved = solve({ step: spec, derived: derivedFor('large-simple', 0.2), catalog: FULL_CATALOG, viewportHeightPx: 844 });
      expect(solved.ok, id).toBe(true);
      if (solved.ok) {
        const shown = solved.value.plans.flatMap((p) => p.nodes.map((n) => n.bind?.field).filter(Boolean));
        expect(new Set(shown), id).toEqual(new Set(spec.fields.map((f) => f.name))); // I6: nothing dropped
      }
    }
  });
});

describe('errors name the problem and never invent copy', () => {
  const errorsOf = (id: StepId, ctx: StepSpecContext): string => {
    const r = buildStepSpec(id, ctx);
    expect(r.ok).toBe(false);
    return r.ok ? '' : r.errors.map((e) => e.detail).join('; ');
  };

  it('steps without a form screen, unknown steps', () => {
    expect(errorsOf('search', hotelCtx())).toMatch(/search \(read\) has no form screen/);
    expect(errorsOf('commit', hotelCtx())).toMatch(/no form screen/);
    expect(errorsOf('nope', hotelCtx())).toMatch(/unknown step nope/);
  });

  it('a step with no title_key, a field with no label', () => {
    const bare = { ...hotelGraph(), steps: hotelGraph().steps.map((s) => (s.id === 'guest_details' ? { ...s, title_key: undefined } : s)) } as unknown as FlowGraph;
    expect(errorsOf('guest_details', hotelCtx({ graph: bare }))).toMatch(/no title_key/);
    expect(errorsOf('guest_details', hotelCtx({ copy: { ...HOTEL_COPY, labels: {} } }))).toMatch(/no label for field guestName/);
  });

  it('a copy key that is not in the table', () => {
    expect(errorsOf('dates', hotelCtx({ hasCopy: () => false }))).toMatch(/step\.dates\.title is not in the copy table/);
    expect(errorsOf('nights', hotelCtx({ copy: { ...HOTEL_COPY, hints: { nights: key('step.nights.nope') } } }))).toMatch(/step\.nights\.nope is not in the copy table/);
  });

  it('unknown actions or args, unsupported types, missing choice data', () => {
    const noSearch = hotelActions.filter((a) => a.name !== 'search_rooms');
    expect(errorsOf('dates', hotelCtx({ actions: noSearch }))).toMatch(/unknown action search_rooms/);
    const enumArg = hotelActions.map((a) => (a.name === 'search_rooms' ? { ...a, inputSchema: { type: 'object', properties: { checkIn: { enum: ['a'] }, nights: { type: 'boolean' }, guests: { type: 'integer' } } } as ActionContract['inputSchema'] } : a));
    expect(errorsOf('dates', hotelCtx({ actions: enumArg }))).toMatch(/checkIn: unsupported type/);
    expect(errorsOf('nights', hotelCtx({ actions: enumArg }))).toMatch(/nights: unsupported type/);
    expect(errorsOf('choose_room', hotelCtx({ copy: { ...HOTEL_COPY, choices: { room: { lines: [], n: undefined as never } } } }))).toMatch(/needs n/);
    expect(errorsOf('choose_room', hotelCtx({ actions: hotelActions.filter((a) => a.name !== 'search_rooms') }))).toMatch(/unknown action search_rooms/);
  });
});

// ---- properties ---------------------------------------------------------------------------

const ACTIONS: readonly ActionContract[] = [
  { name: 'a0', description: 'a0', effect: 'read', inputSchema: { type: 'object', required: ['when', 'count'], properties: { when: { type: 'string', format: 'date' }, count: { type: 'integer', minimum: 2, maximum: 9 }, note: { type: 'string' } } } },
  { name: 'a1', description: 'a1', effect: 'read', inputSchema: { type: 'object', properties: { size: { type: 'number', minimum: 0 }, tag: { type: 'string', maxLength: 5 } } } },
];
const ARGS = ACTIONS.flatMap((a) => Object.keys((a.inputSchema['properties'] as Record<string, unknown>)).map((arg) => ({ action: a.name, arg })));
const arbVault = fc.constantFrom('name', 'email', 'tel', 'off').map((ac) => ({ vault: true as const, autocomplete: ac }));

const arbStep = fc.array(fc.oneof(fc.constantFrom(...ARGS).map((a) => ({ ...a, vault: false as const })), arbVault.map((v) => ({ ...v, action: '', arg: '' }))), { minLength: 1, maxLength: 6 });

type Pick = { vault: boolean; action: string; arg: string; autocomplete?: string };
function graphOf(steps: readonly (readonly Pick[])[]): { graph: FlowGraph; labels: Record<string, CopyKey> } {
  const labels: Record<string, CopyKey> = {};
  const flowSteps = steps.map((fs, si) => {
    const fields: CollectField[] = fs.map((f, i) => {
      const name = `f${si}_${i}`;
      labels[name] = key(`field.${name}.label`);
      return f.vault ? { name, vault: true, ...(f.autocomplete ? { autocomplete: f.autocomplete } : {}) } : { name, action: f.action, arg: f.arg };
    });
    return { id: `s${si}`, kind: 'collect' as const, title_key: key(`step.s${si}.title`), fields, next: `s${si + 1}` };
  });
  return { graph: { version: 1, flow: 'f', title_key: key('flow.f.title'), steps: [...flowSteps, { id: `s${steps.length}`, kind: 'result' as const }] }, labels };
}

const deepFreeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
};

describe('properties', () => {
  it('every collect field appears exactly once, in order; none is invented; vault fields are marked vault', () => {
    fc.assert(
      fc.property(fc.array(arbStep, { minLength: 1, maxLength: 4 }), (steps) => {
        const { graph, labels } = graphOf(steps);
        const ctx = deepFreeze({ graph, actions: ACTIONS, copy: { labels } });
        for (const step of graph.steps) {
          if (step.kind !== 'collect') continue;
          const r = buildStepSpec(step.id, ctx);
          expect(r.ok).toBe(true);
          if (!r.ok) continue;
          const names = step.fields.map((f) => f.name);
          expect(r.spec.fields.map((f) => f.name)).toEqual(names); // exactly once, same order, none invented
          expect(new Set(r.spec.fields.map((f) => f.name)).size).toBe(names.length);
          expect(r.vault).toEqual(step.fields.filter((f) => 'vault' in f).map((f) => f.name));
          for (const f of r.spec.fields) {
            const src = step.fields.find((s) => s.name === f.name) as CollectField;
            if ('vault' in src) expect(f).toMatchObject({ kind: 'text', required: true, ...(src.autocomplete ? { autocomplete: src.autocomplete } : {}) });
            else expect(['text', 'number', 'date']).toContain(f.kind);
          }
          expect(r.spec.step).toBe(step.id);
          expect(buildStepSpec(step.id, ctx)).toEqual(r); // pure: same input, same output, input untouched
        }
      }),
      { numRuns: 200 },
    );
  });

  it('kinds and bounds come from the action schema', () => {
    fc.assert(
      fc.property(fc.constantFrom(...ARGS), ({ action, arg }) => {
        const { graph, labels } = graphOf([[{ vault: false, action, arg }]]);
        const r = buildStepSpec('s0', { graph, actions: ACTIONS, copy: { labels } });
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        const f = r.spec.fields[0]!;
        const props = ACTIONS.find((a) => a.name === action)!.inputSchema['properties'] as Record<string, Record<string, unknown>>;
        const s = props[arg]!;
        expect(f.kind).toBe(s['format'] === 'date' ? 'date' : s['type'] === 'string' ? 'text' : 'number');
        if (f.kind === 'number') {
          expect(f.min).toBe(s['minimum']);
          expect(f.max).toBe(s['maximum']);
        }
        const required = ((ACTIONS.find((a) => a.name === action)!.inputSchema['required'] as string[] | undefined) ?? []).includes(arg);
        expect(f.required === true).toBe(required);
      }),
    );
  });

  it('with a copy table that has no keys, every step fails and names a missing key', () => {
    fc.assert(
      fc.property(fc.array(arbStep, { minLength: 1, maxLength: 3 }), (steps) => {
        const { graph, labels } = graphOf(steps);
        for (const step of graph.steps) {
          if (step.kind !== 'collect') continue;
          const r = buildStepSpec(step.id, { graph, actions: ACTIONS, copy: { labels }, hasCopy: () => false });
          expect(r.ok).toBe(false);
          if (!r.ok) expect(r.errors.some((e) => /is not in the copy table/.test(e.detail))).toBe(true);
        }
      }),
      { numRuns: 50 },
    );
  });
});
