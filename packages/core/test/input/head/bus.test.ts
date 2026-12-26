// The head pointer on the real intent bus, unchanged: a press is a Tap labelled `head`, and the bus's own
// door (busy, stale) still applies to it; the head pointer never retries a refused press (R3).
import { describe, expect, it } from 'vitest';
import type { TargetIndex } from '../../../src/input/head/targets';
import { makeBus } from '../bus-fixtures';
import { poseAt, tgt } from './fixtures';
import { AT_BTN, K, tracking } from './loop-rig';

function setup() {
  const { bus, seen, pending } = makeBus();
  const targets: TargetIndex = {
    collect: () => [tgt('btn', 400, 300, 200, 80)],
    press: () => (bus.submit({ action: '$flow.continue' }), true),
  };
  return { bus, seen, pending, targets };
}

describe('head pointer on the intent bus', () => {
  it('a dwell press reaches the sink as one Tap, via head', async () => {
    const s = setup();
    const r = await tracking({ bus: s.bus, targets: s.targets });
    r.frames(AT_BTN, 60);
    expect(s.seen).toEqual([{ action: '$flow.continue', via: 'head' }]);
  });

  it('a second dwell while the first Tap is still unanswered is refused by the bus and not retried', async () => {
    const s = setup();
    const r = await tracking({ bus: s.bus, targets: s.targets });
    r.frames(AT_BTN, 40);
    r.frames(poseAt({ x: 50, y: 700 }, K), 30);
    r.frames(AT_BTN, 120);
    expect(s.seen).toHaveLength(1);
    s.pending[0]?.settle();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(s.seen).toHaveLength(1); // the refused press did not come back by itself
  });
});
