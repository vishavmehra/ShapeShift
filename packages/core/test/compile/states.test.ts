// design-doc §18 states on the Tree and in the timers: empty (a list with nothing in it says so), slow ("Still
// working" after the pause), and loading (the notices stop when the answer arrives).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { SLOW_NOTICE_MS, STILL_WORKING_MS } from '../../src/config/thresholds';
import { createDataStore } from '../../src/data/store';
import { watchWait, type WaitKey, type WaitTimers } from '../../src/flow/wait-watch';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile, ScreenNode } from '../../src/types';
import { engineCopy } from '../flow/copy-tables';
import { glossary } from '../text/glossary';
import { node, planOf } from './fixtures';

/** Fake timers: `advance(ms)` runs every timer whose time has come, in order. */
function fakeTimers(): WaitTimers & { advance(ms: number): void } {
  let now = 0;
  const pending = new Map<number, { at: number; run: () => void }>();
  let next = 1;
  return {
    set: (run, ms) => {
      pending.set(next, { at: now + ms, run });
      return next++;
    },
    clear: (h) => void pending.delete(h as number),
    advance(ms) {
      now += ms;
      for (const [id, t] of [...pending].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now) {
          pending.delete(id);
          t.run();
        }
      }
    },
  };
}

describe('slow: the notices come after the pause and never after the answer', () => {
  it('says "slow" after SLOW_NOTICE_MS and "still" after STILL_WORKING_MS', () => {
    const t = fakeTimers();
    const said: WaitKey[] = [];
    watchWait((k) => said.push(k), t);
    t.advance(SLOW_NOTICE_MS - 1);
    expect(said).toEqual([]);
    t.advance(1);
    expect(said).toEqual(['status.slow']);
    t.advance(STILL_WORKING_MS - SLOW_NOTICE_MS);
    expect(said).toEqual(['status.slow', 'status.still']);
  });

  it('property: stopping at any moment leaves exactly the notices already due, and none after', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: STILL_WORKING_MS + 2_000 }), fc.integer({ min: 0, max: 10_000 }), (stopAt, later) => {
        const t = fakeTimers();
        const said: WaitKey[] = [];
        const w = watchWait((k) => said.push(k), t);
        t.advance(stopAt);
        w.stop();
        const due = said.slice();
        t.advance(later);
        expect(said).toEqual(due);
        expect(due).toEqual([...(stopAt >= SLOW_NOTICE_MS ? ['status.slow'] : []), ...(stopAt >= STILL_WORKING_MS ? ['status.still'] : [])]);
      }),
    );
  });
});

describe('empty: a list with nothing in it says so', () => {
  const built = buildCopyTable({ ...engineCopy, 'step.title': { text: 'Rooms' }, 'step.card': { text: 'A room' }, 'action.choose.label': { text: 'Choose', boundTo: 'choose' } } as unknown as CopyTableFile);
  if (!built.ok) throw new Error('fixture table must build');
  const h1 = node({ c: 'ss-heading', level: 1, text: 'step.title' });
  const cards = node({ c: 'ss-choice-cards', bind: { action: '$flow.choose' }, items_from: '$data.search.rooms', item: { title: '$item.name', lines: ['step.card'], button: 'action.choose.label' } });
  const draw = (rooms: unknown[], nodes: ScreenNode[] = [h1, cards]): Tree => {
    const data = createDataStore();
    data.put('search' as never, { rooms } as never);
    const env: RenderEnv = { copy: built.table, glossary, locale: 'en-IN', data, currencyOf: () => undefined };
    const r = renderPlan(planOf(nodes), env);
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    return r.value;
  };

  it('draws the core words instead of an empty choice list, and keeps the heading and status', () => {
    const tree = draw([]);
    expect((tree.children ?? []).map((c) => c.tag)).toEqual(['ss-heading', 'ss-text-block', 'ss-status']);
    expect(tree.children?.[1]?.attrs).toMatchObject({ text: 'There is nothing to choose from here. Go back and change an answer.', 'data-ss-empty': '' });
  });

  it('draws the cards as before when there is one row (negative)', () => {
    const tree = draw([{ id: 'r1', name: 'Garden room' }]);
    expect((tree.children ?? []).map((c) => c.tag)).toEqual(['ss-heading', 'ss-choice-cards', 'ss-status']);
  });
});
