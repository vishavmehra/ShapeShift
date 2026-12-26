// S-11: after Undo succeeds the screen is drawn again without the hold line, without More time and without Undo. In lean the room page holds
// several steps, so the step the reducer returns to (the room's details) is the one the page already shows; the redraw cannot depend on the step changing.
import { describe, expect, it } from 'vitest';
import { buttonsOf, makeSite, toGuest, type TestSite } from './fake-site';

const undoOf = (t: TestSite) => t.surface.last.io.chrome?.undo;

describe('Undo draws the screen again', () => {
  for (const mode of ['lean', 'large-simple', 'one-step'] as const) {
    it(`${mode}: the hold is released and the screen no longer offers Undo or More time`, async () => {
      const t = await makeSite({ mode });
      await toGuest(t);
      expect(undoOf(t)).toEqual(expect.objectContaining({ action: 'release_hold' }));
      const drawn = t.surface.shown.length;
      await t.tap('$flow.release_hold');
      expect(t.engine.actions.ran.map((r) => r.name)).toContain('release_hold');
      expect(t.surface.shown.length).toBeGreaterThan(drawn); // drawn again
      expect(undoOf(t)).toBeUndefined();
      expect(buttonsOf(t.surface.last.plan)).not.toContain('$flow.extend_hold');
      // and the visitor can hold again from the screen that is shown (D-91: nothing is left behind)
      const holds = (): number => t.engine.actions.ran.filter((r) => r.name === 'hold_room').length;
      const before = holds();
      await t.tap('$flow.hold_room', { room: 'garden' });
      if (holds() === before) await t.tap('$flow.continue'); // large-simple and one-step: on from the room's details to the hold
      if (holds() === before) await t.tap('$flow.hold_room');
      expect(holds()).toBe(before + 1);
      expect(undoOf(t)).toEqual(expect.objectContaining({ action: 'release_hold' }));
    });
  }
});
