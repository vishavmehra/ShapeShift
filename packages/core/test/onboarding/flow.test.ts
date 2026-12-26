import { describe, expect, it } from 'vitest';
import type { OnboardIntent } from '../../src/catalog/ss-onboard-parts';
import type { OnboardResult } from '../../src/controller/types';
import { startOnboarding, stepOnboarding, viewOf, type OnboardState, type OnboardStep } from '../../src/onboarding/flow';
import { noise, taps } from './taps';

const device = { reason: null } as const;
const SKIP: OnboardIntent = { type: 'tune-skip' };
const CONFIRM: OnboardIntent = { type: 'confirm' };

/** Walks a list of presses and returns the last step. */
function walk(start: OnboardState, ...presses: OnboardIntent[]): OnboardStep {
  let step: OnboardStep = { kind: 'state', state: start };
  for (const p of presses) {
    if (step.kind !== 'state') return step;
    step = stepOnboarding(step.state, p);
  }
  return step;
}
const result = (step: OnboardStep): OnboardResult => {
  if (step.kind !== 'done') throw new Error(`expected done, got ${step.kind}`);
  return step.result;
};
const at = (step: OnboardStep): OnboardState => {
  if (step.kind !== 'state') throw new Error(`expected state, got ${step.kind}`);
  return step.state;
};

describe('onboarding flow (flow.md S-01)', () => {
  it('S-01a: previews, then pace for Large and simple, then the optional check, a summary, then done', () => {
    const s = startOnboarding(device);
    expect(s.screen).toBe('choose');
    expect(at(walk(s, { type: 'answer', value: 'large' })).screen).toBe('pace');
    expect(at(walk(s, { type: 'answer', value: 'large' }, { type: 'pace', value: 'one' }))).toMatchObject({ screen: 'tune', family: 'one-step' });
    const summary = walk(s, { type: 'answer', value: 'large' }, { type: 'pace', value: 'one' }, SKIP);
    expect(at(summary)).toMatchObject({ screen: 'summary', family: 'one-step' });
    const done = result(walk(s, { type: 'answer', value: 'large' }, { type: 'pace', value: 'few' }, SKIP, CONFIRM));
    expect(done).toEqual({ preset: 'large-simple', locale: null, share: true, memory: false, pointer: null });
  });

  it('Standard offers the pointing check, and skipping it yields the lean preset with standard sizes', () => {
    const s = startOnboarding(device);
    expect(at(walk(s, { type: 'answer', value: 'standard' })).screen).toBe('tune');
    const r = result(walk(s, { type: 'answer', value: 'standard' }, SKIP, CONFIRM));
    expect(r).toMatchObject({ preset: 'keyboard-fast', pointer: null });
  });

  it('S-01d: screen reader friendly skips the previews and the check, and keeps the finer preset', () => {
    const r = walk(startOnboarding(device), { type: 'answer', value: 'screen-reader' });
    expect(at(r)).toMatchObject({ screen: 'summary', family: 'lean', preset: 'screen-reader', pointable: false });
    expect(viewOf(at(r))).toMatchObject({ screen: 'summary', pointing: null });
    expect(result(walk(startOnboarding(device), { type: 'answer', value: 'screen-reader' }, CONFIRM))).toMatchObject({ preset: 'screen-reader', pointer: null });
  });

  it('S-01b: choose from a list instead, and Continue waits for a pick; no check is forced on a list pick', () => {
    const list = walk(startOnboarding(device), { type: 'pick-list' });
    expect(at(list).screen).toBe('pick');
    const stuck = walk(startOnboarding(device), { type: 'pick-list' }, { type: 'continue' });
    expect(at(stuck)).toMatchObject({ screen: 'pick', family: null });
    const done = walk(startOnboarding(device), { type: 'pick-list' }, { type: 'pick', family: 'one-step' }, { type: 'continue' }, CONFIRM);
    expect(result(done).preset).toBe('one-step');
  });

  it('S-01c: cancel from any screen, the check included, saves nothing', () => {
    const s = startOnboarding(device);
    expect(walk(s, { type: 'cancel' }).kind).toBe('cancel');
    expect(walk(s, { type: 'answer', value: 'large' }, { type: 'cancel' }).kind).toBe('cancel');
    expect(walk(s, { type: 'pick-list' }, { type: 'cancel' }).kind).toBe('cancel');
    expect(walk(s, { type: 'answer', value: 'standard' }, { type: 'cancel' }).kind).toBe('cancel');
    expect(walk(s, { type: 'answer', value: 'standard' }, { type: 'tapped', samples: taps(200, 150) }, { type: 'cancel' }).kind).toBe('cancel');
  });

  it('Back returns to the previous screen', () => {
    const s = startOnboarding(device);
    expect(at(walk(s, { type: 'answer', value: 'large' }, { type: 'back' })).screen).toBe('choose');
    expect(at(walk(s, { type: 'pick-list' }, { type: 'back' })).screen).toBe('choose');
  });

  it('the summary can change the look, the pointing, the sharing and the storage in place', () => {
    const summary = at(walk(startOnboarding(device), { type: 'answer', value: 'standard' }, SKIP));
    expect(at(stepOnboarding(summary, { type: 'change', row: 'look' })).screen).toBe('choose');
    expect(at(stepOnboarding(summary, { type: 'change', row: 'pointing' })).screen).toBe('tune');
    const share = at(stepOnboarding(summary, { type: 'change', row: 'share' }));
    expect(share).toMatchObject({ screen: 'summary', share: false, focus: 'share' });
    const store = at(stepOnboarding(summary, { type: 'change', row: 'store' }));
    expect(store).toMatchObject({ screen: 'summary', memory: true, focus: 'store' });
    expect(result(stepOnboarding(store, CONFIRM)).memory).toBe(true);
  });

  it('when the browser cannot store, the store line is a fact: it cannot be toggled and the result is memory', () => {
    const s = startOnboarding({ reason: 'unavailable' });
    expect(s).toMatchObject({ memory: true, storeUnavailable: true });
    const summary = at(walk(s, { type: 'answer', value: 'standard' }, SKIP));
    expect(at(stepOnboarding(summary, { type: 'change', row: 'store' })).memory).toBe(true);
    expect(result(stepOnboarding(summary, CONFIRM)).memory).toBe(true);
  });

  it('shared-computer mode: nothing is kept, and the line cannot be changed', () => {
    const s = startOnboarding({ reason: 'chosen' }, true);
    expect(s).toMatchObject({ memory: true, kiosk: true, storeUnavailable: false });
    const summary = at(walk(s, { type: 'answer', value: 'standard' }, SKIP));
    expect(viewOf(summary)).toMatchObject({ kiosk: true, memory: true });
    expect(at(stepOnboarding(summary, { type: 'change', row: 'store' })).memory).toBe(true);
    expect(result(stepOnboarding(summary, CONFIRM)).memory).toBe(true);
  });

  it('a shared-computer choice made earlier starts the summary as memory-only', () => {
    expect(startOnboarding({ reason: 'chosen' })).toMatchObject({ memory: true, storeUnavailable: false, kiosk: false });
  });

  it('ignores presses that mean nothing on a screen, and confirm before a choice', () => {
    const s = startOnboarding(device);
    expect(walk(s, { type: 'confirm' })).toEqual({ kind: 'state', state: s });
    expect(walk(s, { type: 'continue' })).toEqual({ kind: 'state', state: s });
    const tune = at(walk(s, { type: 'answer', value: 'standard' }));
    expect(walk(tune, { type: 'confirm' })).toEqual({ kind: 'state', state: tune });
  });

  it('the result carries a preset, sharing, storage and the fitted pointing: no tap record, no text', () => {
    const r = result(walk(startOnboarding(device), { type: 'answer', value: 'large' }, { type: 'pace', value: 'few' }, SKIP, CONFIRM));
    expect(Object.keys(r).sort()).toEqual(['locale', 'memory', 'pointer', 'preset', 'share']);
  });
});

describe('the pointing check in onboarding (flow.md S-02)', () => {
  const toTune = (): OnboardState => at(walk(startOnboarding(device), { type: 'answer', value: 'standard' }));

  it('a good fit is kept as the ability, in words on the next screen, and carried into the result', () => {
    const tuned = at(stepOnboarding(toTune(), { type: 'tapped', samples: taps(200, 220) }));
    expect(tuned.screen).toBe('tuned');
    expect(tuned.pointer).toMatchObject({ errorRate: 0 });
    expect(tuned.pointer?.b).toBeCloseTo(220, 3);
    expect(viewOf(tuned)).toMatchObject({ screen: 'tuned', pointing: { kind: 'measured' } });
    const done = result(walk(tuned, { type: 'continue' }, CONFIRM));
    expect(done.pointer?.a).toBeCloseTo(200, 3);
  });

  it('a larger miss rate gives bigger buttons in words', () => {
    const calm = viewOf(at(stepOnboarding(toTune(), { type: 'tapped', samples: taps(200, 220) })));
    const shaky = viewOf(at(stepOnboarding(toTune(), { type: 'tapped', samples: taps(200, 220, { misses: 6 }) })));
    if (calm.screen !== 'tuned' || shaky.screen !== 'tuned' || calm.pointing.kind !== 'measured' || shaky.pointing.kind !== 'measured') throw new Error('expected measured');
    expect(shaky.pointing.cm).toBeGreaterThan(calm.pointing.cm);
  });

  it('a poor fit falls back to standard sizes: "We\'ll use standard sizes", nothing guessed', () => {
    const tuned = at(stepOnboarding(toTune(), { type: 'tapped', samples: noise() }));
    expect(tuned.screen).toBe('tuned');
    expect(tuned.pointer).toBeNull();
    expect(viewOf(tuned)).toEqual({ screen: 'tuned', pointing: { kind: 'standard' } });
  });

  it('too few taps is also standard sizes', () => {
    expect(at(stepOnboarding(toTune(), { type: 'tapped', samples: taps(200, 220).slice(0, 5) })).pointer).toBeNull();
  });

  it('Try again clears the result and returns to the check; Skip from the summary keeps an earlier result', () => {
    const tuned = at(stepOnboarding(toTune(), { type: 'tapped', samples: taps(200, 220) }));
    expect(at(stepOnboarding(tuned, { type: 'retry' }))).toMatchObject({ screen: 'tune', pointer: null });
    const summary = at(stepOnboarding(tuned, { type: 'continue' }));
    const again = at(stepOnboarding(summary, { type: 'change', row: 'pointing' }));
    expect(at(stepOnboarding(again, SKIP))).toMatchObject({ screen: 'summary' });
    expect(at(stepOnboarding(again, SKIP)).pointer).not.toBeNull();
  });

  it('changing to screen reader friendly drops any measured pointing', () => {
    const tuned = at(stepOnboarding(toTune(), { type: 'tapped', samples: taps(200, 220) }));
    const summary = at(stepOnboarding(tuned, { type: 'continue' }));
    const choose = at(stepOnboarding(summary, { type: 'change', row: 'look' }));
    const sr = at(stepOnboarding(choose, { type: 'answer', value: 'screen-reader' }));
    expect(sr.pointer).toBeNull();
    expect(result(stepOnboarding(sr, CONFIRM)).pointer).toBeNull();
  });
});

describe('viewOf', () => {
  it('NEW-15: the language is the visitor\'s own pick on the summary, goes round the list, and is never read from the browser', () => {
    const summary = at(walk(startOnboarding(device), { type: 'answer', value: 'screen-reader' }));
    expect(summary.locale).toBeNull(); // nothing is chosen for them
    expect(viewOf(summary)).toMatchObject({ screen: 'summary', locale: null });
    const hindi = at(stepOnboarding(summary, { type: 'change', row: 'language' }));
    expect(hindi.locale).toBe('hi-IN');
    expect(hindi.focus).toBe('language');
    expect(at(stepOnboarding(hindi, { type: 'change', row: 'language' })).locale).toBe('en-IN');
    expect(result(stepOnboarding(hindi, CONFIRM)).locale).toBe('hi-IN');
    expect(result(stepOnboarding(summary, CONFIRM)).locale).toBeNull();
  });

  it('describes each screen for <ss-onboard>', () => {
    const s = startOnboarding(device);
    expect(viewOf(s)).toEqual({ screen: 'choose' });
    expect(viewOf({ ...s, screen: 'pace' })).toEqual({ screen: 'pace' });
    expect(viewOf({ ...s, screen: 'tune' })).toEqual({ screen: 'tune' });
    expect(viewOf({ ...s, screen: 'pick' })).toEqual({ screen: 'pick', family: '' });
    expect(viewOf({ ...s, screen: 'pick', family: 'one-step' })).toEqual({ screen: 'pick', family: 'one-step' });
    expect(viewOf({ ...s, screen: 'summary', family: 'lean' })).toEqual({
      screen: 'summary', family: 'lean', locale: null, share: true, memory: false, storeUnavailable: false, kiosk: false, pointing: { kind: 'standard' },
    });
    expect(viewOf({ ...s, screen: 'summary', family: 'lean', focus: 'share' })).toMatchObject({ focus: 'share' });
  });
});
