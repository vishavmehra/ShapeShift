// The skeleton wiring (performance.md 4.2): one begin per drawPage, around the whole ladder (not per rung), ended with what happened.
import { describe, expect, it } from 'vitest';
import { NO_SPANS } from '../../src/obs/spans';
import { createDrawPage } from '../../src/shell/draw-page';
import type { ScreenIO } from '../../src/shell/surface';

const plan = { nodes: [{ c: 'ss-heading', level: 1, text: 'step.title' }], source: 'live' };

function setup(commit: boolean, generation: () => number): { draw: () => Promise<void>; calls: unknown[][]; shows: () => number } {
  const calls: unknown[][] = [];
  let shows = 0;
  const surface = {
    skeleton: {
      begin: (heading: string) => {
        calls.push(['begin', heading]);
        return (committed: boolean, current: boolean) => void calls.push(['end', committed, current]);
      },
      cancel: () => undefined,
    },
    show: async (p: unknown, io: ScreenIO) => {
      shows += 1;
      if (commit) io.committed?.({ plan: p, source: undefined } as never);
    },
  };
  const drawPage = createDrawPage({
    d: { spans: NO_SPANS, surface, screens: {} } as never,
    graph: { steps: [] } as never,
    ix: { byId: new Map() } as never,
    data: {} as never,
    reader: {} as never,
    details: {} as never,
    text: () => (key) => (key === 'step.title' ? ('Your stay' as never) : undefined),
    state: () => ({ step: 's1', answers: {} }) as never,
    mode: () => 'lean',
    derived: () => ({ classId: 'C1', tokens: { locale: 'en' } }) as never,
    needs: () => undefined,
    pages: () => [],
    page: () => 0,
    stopped: () => false,
    generation,
    hold: () => undefined,
    press: async () => true,
    leaveQuestion: () => undefined,
  });
  return { draw: () => drawPage({ step: 's1', answers: {} } as never, 1, undefined, undefined, plan as never), calls, shows: () => shows };
}

describe('drawPage and the skeleton', () => {
  it('begins once with the screen heading and ends committed and current', async () => {
    const t = setup(true, () => 1);
    await t.draw();
    expect(t.calls).toEqual([['begin', 'Your stay'], ['end', true, true]]);
    expect(t.shows()).toBe(1);
  });

  it('a screen replaced while it was built ends not committed and not current', async () => {
    const t = setup(false, () => 2); // a newer generation than the one drawn
    await t.draw();
    expect(t.calls).toEqual([['begin', 'Your stay'], ['end', false, false]]);
  });
});
