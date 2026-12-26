// The one list of the screens of a mode (flow/mode-screen.ts), for the build-time search to lay out the same screens the
// shell shows (D-156). Real hotel; the numbers are the ones the regression journeys measure: lean 4, large-simple 7.
import { describe, expect, it } from 'vitest';
import { modeScreens, type ModeScreen } from '../../src/flow/mode-screen';
import type { StepSpecContext } from '../../src/flow/step-spec';
import { deriveFor } from '../../src/shell/modes';
import type { CopyKey } from '../../src/types';
import { hotelActions, hotelGraph } from './hotel';
import { hasCopy, spec } from './real-hotel';

const ctx = (over: Partial<StepSpecContext> = {}): StepSpecContext => ({ graph: hotelGraph(), actions: hotelActions, copy: spec, hasCopy, ...over });
const screens = (mode: Parameters<typeof deriveFor>[0], over: Partial<StepSpecContext> = {}): readonly ModeScreen[] => {
  const r = modeScreens(ctx(over), deriveFor(mode));
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.screens;
};
const kinds = (list: readonly ModeScreen[]): string[] => list.map((s) => `${s.kind}:${s.step}`);

describe('modeScreens: the hotel', () => {
  it('lean: the stay asked as a run from its first question, the room page twice, one review, the result', () => {
    const list = screens('lean');
    expect(kinds(list)).toEqual(['run:dates', 'single:nights', 'single:guests', 'stay-list:choose_room', 'stay-held:guest_details', 'single:review', 'single:result']);
    const first = list[0];
    expect(first?.kind === 'run' && first.steps).toEqual(['dates', 'nights', 'guests']);
  });

  it('lean: the room page is the list (its button holds) and the held page with the details to put above the fields', () => {
    const list = screens('lean');
    const page = list.find((s) => s.kind === 'stay-list');
    const held = list.find((s) => s.kind === 'stay-held');
    expect(page?.kind === 'stay-list' && page.spec.submit.action).toBe('$flow.hold_room');
    expect(held?.kind === 'stay-held' && held.steps).toEqual(['guest_details', 'room_details']);
    expect(held?.kind === 'stay-held' && held.details.step).toBe('room_details');
  });

  it('a site that did not write the headings gets one step a screen: no run, no room page', () => {
    const none = (k: CopyKey): boolean => hasCopy(k) && !String(k).endsWith('.run') && !String(k).endsWith('.hold');
    const list = screens('lean', { hasCopy: none });
    expect(list.some((s) => s.kind === 'run' || s.kind === 'stay-list' || s.kind === 'stay-held')).toBe(false);
    expect(kinds(list)).toContain('single:room_details');
  });

  it('large-simple has no room page; one-step gives the hold a screen of its own', () => {
    expect(screens('large-simple').some((s) => s.kind === 'stay-list')).toBe(false);
    expect(kinds(screens('one-step'))).toContain('single:hold');
    expect(kinds(screens('lean'))).not.toContain('single:hold');
  });

  it('never lists a read, the irreversible step or a step the room page passes through', () => {
    for (const mode of ['lean', 'large-simple', 'one-step'] as const) {
      const steps = screens(mode).flatMap((s) => s.steps);
      expect(steps).not.toContain('search');
      expect(steps).not.toContain('commit');
    }
    expect(screens('lean').flatMap((s) => s.steps).filter((s) => s === 'room_details')).toHaveLength(1); // only inside the held page
  });
});
