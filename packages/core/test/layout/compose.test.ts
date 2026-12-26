// D-156: the lean room page keeps the held room's details above the guest's fields. composeHeld only moves nodes the
// solver made: nothing is added, renamed or dropped but the info plan's own buttons, and its heading goes one level down.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { composeHeld } from '../../src/layout/compose';
import { solve } from '../../src/layout/solver';
import type { InfoSpec, StepSpec } from '../../src/layout/spec';
import type { ScreenNode, ScreenPlan } from '../../src/types';
import { derivedFor, field, key } from './fixtures';
import { LIVE_CATALOG } from './screen-fixtures';

const plan = (step: string, nodes: ScreenNode[], moreDetails: ScreenPlan['moreDetails'] = []): ScreenPlan => ({
  v: 2,
  catalog: '0.4.0',
  step,
  class: 'C1',
  nodes,
  moreDetails,
  source: 'live',
});
const h = (text: string, level: 1 | 2 = 1): ScreenNode => ({ c: 'ss-heading', level, text: key(text) });
const para = (text: string): ScreenNode => ({ c: 'ss-text-block', text: key(text) });
const input = (name: string): ScreenNode => ({ c: 'ss-text', label: key(`label.${name}`), bind: { field: name }, required: true });
const button = (label: string, action: string): ScreenNode => ({ c: 'ss-button', label: key(label), bind: { action: action as never }, variant: 'primary' });

const FORM = plan('guest_details', [h('page.title'), para('hold.until'), button('hold.more', '$flow.extend'), input('guestName'), input('guestEmail'), button('go', '$flow.continue'), button('back', '$flow.back')]);
const INFO = plan('room_details', [h('room.name'), para('fact.a'), para('fact.b'), { c: 'ss-more-details', text: key('more.n'), count: '$data.x.n' } as ScreenNode, button('hold', '$flow.hold_room'), button('back', '$flow.back')], ['get_room_details.accessibility']);

const names = (p: ScreenPlan): string[] => p.nodes.map((n) => `${n.c}:${n.text ?? n.label ?? n.bind?.field ?? ''}`);

describe('composeHeld', () => {
  it('the details sit under the hold lines and above the first question; the heading is level two; the info buttons are gone', () => {
    const out = composeHeld(FORM, INFO);
    expect(names(out)).toEqual([
      'ss-heading:page.title',
      'ss-text-block:hold.until',
      'ss-button:hold.more',
      'ss-heading:room.name',
      'ss-text-block:fact.a',
      'ss-text-block:fact.b',
      'ss-more-details:more.n',
      'ss-text:label.guestName',
      'ss-text:label.guestEmail',
      'ss-button:go',
      'ss-button:back',
    ]);
    expect(out.nodes.filter((n) => n.c === 'ss-heading').map((n) => n.level)).toEqual([1, 2]);
    expect(out.nodes.filter((n) => n.c === 'ss-button').map((n) => n.bind?.action)).toEqual(['$flow.extend', '$flow.continue', '$flow.back']);
  });

  it('the page keeps the form\'s step, class, version and source; the details are counted (I6)', () => {
    const out = composeHeld(FORM, INFO);
    expect(out).toMatchObject({ v: 2, step: 'guest_details', class: 'C1', source: 'live' });
    expect(out.moreDetails).toEqual(['get_room_details.accessibility']);
  });

  it('no hold lines: the details still come before the questions', () => {
    const bare = plan('guest_details', [h('page.title'), input('guestName'), button('go', '$flow.continue')]);
    expect(names(composeHeld(bare, INFO)).slice(0, 3)).toEqual(['ss-heading:page.title', 'ss-heading:room.name', 'ss-text-block:fact.a']);
  });

  it('a form with no question puts the details before the first button', () => {
    const none = plan('x', [h('page.title'), button('go', '$flow.continue')]);
    expect(names(composeHeld(none, INFO))[1]).toBe('ss-heading:room.name');
  });

  it('pure: neither plan is changed, and the same inputs give the same plan', () => {
    const before = JSON.stringify([FORM, INFO]);
    const a = composeHeld(FORM, INFO);
    expect(JSON.stringify([FORM, INFO])).toBe(before);
    expect(composeHeld(FORM, INFO)).toEqual(a);
  });

  it('property: every node of the form stays in order, every non-button node of the info follows in order, nothing else appears', () => {
    const nodeArb = fc.constantFrom<ScreenNode>(para('a'), para('b'), para('c'), input('f1'), button('b1', '$flow.continue'), h('t', 2));
    fc.assert(
      fc.property(fc.array(nodeArb, { minLength: 0, maxLength: 8 }), fc.array(nodeArb, { minLength: 0, maxLength: 8 }), (a, b) => {
        const form = plan('f', [h('title'), ...a]);
        const info = plan('i', [h('room'), ...b]);
        const out = composeHeld(form, info);
        const infoBody = info.nodes.filter((n) => n.c !== 'ss-button').map((n): ScreenNode => (n.c === 'ss-heading' ? { ...n, level: 2 as const } : n));
        expect(out.nodes.length).toBe(form.nodes.length + infoBody.length);
        // the form's nodes, in order, are a subsequence of the result; so are the info's kept nodes
        const sub = (part: readonly ScreenNode[]): boolean => {
          let at = 0;
          for (const n of out.nodes) if (at < part.length && JSON.stringify(n) === JSON.stringify(part[at])) at += 1;
          return at === part.length;
        };
        expect(sub(form.nodes)).toBe(true);
        expect(sub(infoBody)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});

describe('composeHeld over what the solver makes (lean)', () => {
  const LEAN = derivedFor('keyboard-fast', 200);
  const formSpec: StepSpec = {
    step: 'guest_details',
    title: key('page.title'),
    fields: [{ ...field(0, 'text'), name: 'guestName', label: key('label.guestName'), required: true, vault: true }],
    submit: { label: key('go'), action: '$flow.continue' },
    advance: { label: key('action.next.label'), action: '$flow.next' },
  };
  const infoSpec: InfoSpec = {
    kind: 'info',
    step: 'room_details',
    title: key('room.name'),
    blocks: [{ text: key('fact.a') }],
    details: { text: key('more.n'), fields: ['get_room_details.accessibility'] },
    submit: { label: key('hold'), action: '$flow.hold_room' },
  };

  it('two solved plans make one page: the form\'s one question, the info\'s one block, both headings, the details counted', () => {
    const f = solve({ step: formSpec, derived: LEAN, catalog: LIVE_CATALOG, viewportHeightPx: 800 });
    const i = solve({ step: infoSpec, derived: LEAN, catalog: LIVE_CATALOG, viewportHeightPx: 800 });
    if (!f.ok || !i.ok) throw new Error(`solve: ${f.ok ? '' : `form ${f.reason} ${f.detail ?? ''}`} ${i.ok ? '' : `info ${i.reason} ${i.detail ?? ''}`}`);
    const out = composeHeld(f.value.plans[0] as ScreenPlan, i.value.plans[0] as ScreenPlan);
    expect(out.nodes.filter((n) => n.c === 'ss-heading')).toHaveLength(2);
    expect(out.nodes.filter((n) => n.bind?.field !== undefined).map((n) => n.bind?.field)).toEqual(['guestName']);
    expect(out.nodes.filter((n) => n.c === 'ss-button').map((n) => n.bind?.action)).toEqual(['$flow.continue']);
    expect(out.moreDetails).toEqual(['get_room_details.accessibility']);
    expect(out.page).toBeUndefined();
  });
});
