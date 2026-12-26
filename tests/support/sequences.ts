/**
 * Every flow.md sequence ID and the test that proves it (flow.md §12 "Mapping sequences to tests"; T-438). `mention` is a phrase that must
 * still be in the file, so a renamed or emptied test shows up in tests/e2e/sequences.spec.ts. `gap` rows say what is missing.
 */
export interface SequenceRow {
  readonly id: string;
  readonly file: string;
  readonly mention: string;
  readonly kind: 'e2e' | 'unit' | 'component';
}
export interface SequenceGap { readonly id: string; readonly note: string }

export const SEQUENCES: readonly SequenceRow[] = [
  { id: 'S-01', file: 'tests/onboarding/onboarding.pw.ts', mention: 'S-01', kind: 'component' },
  { id: 'S-01b', file: 'tests/onboarding/onboarding.pw.ts', mention: 'S-01b', kind: 'component' },
  { id: 'S-01c', file: 'tests/onboarding/onboarding.pw.ts', mention: 'S-01c', kind: 'component' },
  { id: 'S-01d', file: 'tests/onboarding/onboarding.pw.ts', mention: 'S-01d', kind: 'component' },
  { id: 'S-02', file: 'tests/onboarding/pointing.pw.ts', mention: 'S-02', kind: 'component' },
  { id: 'S-10', file: 'tests/e2e/gate.spec.ts', mention: 'S-10 to S-12', kind: 'e2e' },
  { id: 'S-10a', file: 'tests/e2e/states.spec.ts', mention: 'Empty: the nearest free days are offered', kind: 'e2e' },
  { id: 'S-11', file: 'tests/e2e/gate.spec.ts', mention: 'S-11:', kind: 'e2e' },
  { id: 'S-12', file: 'tests/e2e/gate.spec.ts', mention: 'S-12:', kind: 'e2e' },
  { id: 'S-12b', file: 'tests/e2e/gate.spec.ts', mention: 'S-12b', kind: 'e2e' },
  { id: 'S-12c', file: 'packages/core/test/flow/teachback.test.ts', mention: 'S-12c', kind: 'unit' },
  { id: 'S-12d', file: 'tests/e2e/gate.spec.ts', mention: 'S-12d', kind: 'e2e' },
  { id: 'S-12e', file: 'tests/fault/flow-f07-hold-expired.spec.ts', mention: 'F-07a', kind: 'e2e' },
  { id: 'S-13', file: 'tests/e2e/gate-reconcile.spec.ts', mention: 'S-13', kind: 'e2e' },
  { id: 'S-20', file: 'tests/e2e/concierge.spec.ts', mention: 'S-20', kind: 'e2e' },
  { id: 'S-21', file: 'tests/speech/speak-toggle.pw.ts', mention: 'S-21', kind: 'component' },
  { id: 'S-22', file: 'packages/core/test/input/voice/voice-controller.test.ts', mention: 'S-22', kind: 'unit' },
  { id: 'S-30', file: 'tests/e2e/steward.spec.ts', mention: 'S-30', kind: 'e2e' },
  { id: 'S-30b', file: 'tests/e2e/steward.spec.ts', mention: 'declining the card', kind: 'e2e' },
  { id: 'S-30c', file: 'tests/redteam/rt-03-04-08-peers.spec.ts', mention: 'could not adapt', kind: 'e2e' },
  { id: 'S-31', file: 'tests/e2e/steward.spec.ts', mention: 'S-31', kind: 'e2e' },
  { id: 'S-40', file: 'tests/e2e/taxi.spec.ts', mention: 'S-40', kind: 'e2e' },
  { id: 'S-50', file: 'tests/e2e/settings.spec.ts', mention: 'S-50 Change a setting mid-flow', kind: 'e2e' },
  { id: 'S-51', file: 'tests/e2e/settings.spec.ts', mention: 'S-51 Pause and show original', kind: 'e2e' },
  { id: 'S-52', file: 'tests/e2e/settings.spec.ts', mention: 'S-52 Forget me', kind: 'e2e' },
  { id: 'S-53', file: 'tests/e2e/settings.spec.ts', mention: 'S-53', kind: 'e2e' },
  { id: 'S-54', file: 'packages/core/test/flow/hold-timer.test.ts', mention: 'S-54', kind: 'unit' },
];

/** Sequences proved on a component page or a unit, not on the hotel's own screens. None now: the hotel mounts the control strip (S-50 to S-52 run in tests/e2e/settings.spec.ts). */
export const NOT_ON_THE_HOTEL: readonly SequenceGap[] = [];
