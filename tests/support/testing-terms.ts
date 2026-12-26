/**
 * The testing terms of docs/glossary.md §11A, the property list of docs/testing.md §4.1 and the red-team list of docs/audit.md §6C, each tied to
 * the file that proves it (gap T-524). `mention` is a phrase the file must still hold, so a renamed or emptied test shows up in
 * tests/e2e/testing-terms.spec.ts. A row with `gap` says what is missing instead of pretending; nothing here is a test result.
 */
export interface Evidence {
  readonly id: string;
  readonly file: string;
  readonly mention: string;
  /** What is missing, when the evidence is not a test of the term itself. */
  readonly gap?: string;
}

const flow = 'packages/core/test/flow/properties.test.ts';
const compile = 'packages/core/test/compile';

/** docs/testing.md §4.1: one row per PR-nn. PR-15 and PR-19 carry no id in their test files; the phrase is the test's own. */
export const PROPERTIES: readonly Evidence[] = [
  { id: 'PR-01', file: flow, mention: 'PR-01' },
  { id: 'PR-02', file: flow, mention: 'PR-02' },
  { id: 'PR-03', file: flow, mention: 'PR-03' },
  { id: 'PR-04', file: 'packages/core/test/flow/merged-run.property.test.ts', mention: 'PR-04' },
  { id: 'PR-05', file: 'packages/core/test/layout/ability-bins.test.ts', mention: 'PR-05' },
  { id: 'PR-06', file: 'packages/core/test/layout/merge.test.ts', mention: 'PR-06' },
  { id: 'PR-07', file: `${compile}/catalog-only.property.test.ts`, mention: 'PR-07' },
  { id: 'PR-08', file: `${compile}/typed-bindings.property.test.ts`, mention: 'PR-08' },
  { id: 'PR-09', file: `${compile}/commitment.property.test.ts`, mention: 'PR-09' },
  { id: 'PR-10', file: `${compile}/fidelity.property.test.ts`, mention: 'PR-10' },
  { id: 'PR-11', file: `${compile}/parity.property.test.ts`, mention: 'PR-11' },
  { id: 'PR-12', file: `${compile}/honest-labels.property.test.ts`, mention: 'PR-12' },
  { id: 'PR-13', file: `${compile}/complete-review.property.test.ts`, mention: 'PR-13' },
  { id: 'PR-14', file: 'packages/core/test/cruse/chunk.test.ts', mention: 'PR-14' },
  { id: 'PR-15', file: 'packages/core/test/ports/action-queue.test.ts', mention: 'idemKey = SHA-256' },
  { id: 'PR-16', file: 'packages/core/test/derive/derive.test.ts', mention: 'PR-16' },
  { id: 'PR-17', file: 'packages/core/test/text/placeholders.test.ts', mention: 'PR-17' },
  { id: 'PR-18', file: 'packages/core/test/input/voice/ladder.property.test.ts', mention: 'PR-18' },
  { id: 'PR-19', file: 'packages/core/test/input/intent-bus.property.test.ts', mention: 'R5 style' },
];

/**
 * The protected tests (CLAUDE.md 4.5, docs/testing.md §4.1): the property tests of the invariants I1 to I8. Each file must hold at least two
 * property runs and a test that names a failing case, so a file cut down to its positive half is caught. (A proxy for "positive and negative":
 * the review of a weakened test stays a person's.)
 */
export const INVARIANT_FILES: readonly { readonly invariant: string; readonly file: string }[] = [
  { invariant: 'I1', file: `${compile}/catalog-only.property.test.ts` },
  { invariant: 'I2', file: `${compile}/typed-bindings.property.test.ts` },
  { invariant: 'I3', file: `${compile}/commitment.property.test.ts` },
  { invariant: 'I4', file: `${compile}/fidelity.property.test.ts` },
  { invariant: 'I5', file: `${compile}/audited.property.test.ts` },
  { invariant: 'I6', file: `${compile}/parity.property.test.ts` },
  { invariant: 'I7', file: `${compile}/honest-labels.property.test.ts` },
  { invariant: 'I8', file: `${compile}/complete-review.property.test.ts` },
];

/** docs/glossary.md §11A "Testing terms". */
export const TERMS: readonly Evidence[] = [
  { id: 'Unit test', file: 'packages/core/test/flow/flow.test.ts', mention: 'describe(' },
  { id: 'Property test', file: flow, mention: 'fc.assert' },
  { id: 'Arbitrary', file: 'packages/core/test/arbitraries/index.ts', mention: 'arbFlowEvents' },
  { id: 'Shrinking', file: flow, mention: 'fc.assert', gap: 'fast-check does the shrinking; nothing in the repository tests it, the property tests rely on it' },
  { id: 'Component test (L0)', file: 'packages/core/test/catalog/icons.pw.ts', mention: '@playwright/test' },
  { id: 'e2e test', file: 'tests/e2e/gate.spec.ts', mention: 'S-10 to S-12' },
  { id: 'SR test', file: 'tests/sr/screen-change.vo.spec.ts', mention: 'VoiceOver', gap: 'written, never run on a Mac: tests/sr/__transcripts__ is empty (T-431)' },
  { id: 'Fault test', file: 'tests/fault/support/matrix.ts', mention: 'F-04' },
  { id: 'Regression suite', file: 'packages/cli/test/regress.test.ts', mention: 'regress' },
  { id: 'Fixture', file: 'tests/fixtures/voice/wav.ts', mention: 'WAV', gap: 'generated clips and streams only; no recorded VoiceOver transcript, voice or landmark stream (T-556)' },
  { id: 'Eval set', file: 'tests/evals/run.mjs', mention: 'concierge' },
  { id: 'Smoke test', file: 'tests/prod-smoke/playwright.config.ts', mention: 'prod' },
  { id: 'Flaky test', file: 'playwright.config.ts', mention: 'flaky-test policy' },
  { id: 'Golden file', file: 'tests/regression/gate-journey.spec.ts', mention: 'journey-' },
  { id: 'Mock proxy', file: 'packages/proxy/test/mock.test.ts', mention: 'mock' },
  { id: 'PR-xx property test', file: flow, mention: 'PR-01' },
  { id: 'Protected test', file: 'packages/core/test/compile/catalog-only.property.test.ts', mention: 'fc.assert' },
  { id: 'Fault matrix', file: 'tests/fault/support/matrix.ts', mention: 'One row says which file holds the test' },
  { id: 'Regression agents', file: 'packages/cli/src/regress.ts', mention: 'agent' },
  { id: 'Red team', file: 'tests/redteam/byok-state.spec.ts', mention: 'BYOK' },
  { id: 'Screen-reader job', file: 'tests/sr/screen-change.vo.spec.ts', mention: 'VoiceOver', gap: 'written, never run on a Mac (npm run sr needs one); tests/sr/__transcripts__ is empty (T-431)' },
  { id: 'Pre-freeze checklist', file: 'tools/pre-freeze.mjs', mention: 'needs a person' },
];

/** docs/audit.md §6C: RT-01 to RT-10 and where each runs. RT-05 to RT-07 are the compiler's property tests under their invariant, not named RT. */
export const RED_TEAM: readonly Evidence[] = [
  { id: 'RT-01', file: 'tests/redteam/rt-01-02-hostile-text.spec.ts', mention: 'RT-01' },
  { id: 'RT-02', file: 'tests/redteam/rt-01-02-hostile-text.spec.ts', mention: 'RT-02' },
  { id: 'RT-03', file: 'tests/redteam/rt-03-04-08-peers.spec.ts', mention: 'RT-03' },
  { id: 'RT-04', file: 'tests/redteam/rt-03-04-08-peers.spec.ts', mention: 'RT-04' },
  { id: 'RT-05', file: `${compile}/honest-labels.property.test.ts`, mention: 'PR-12', gap: 'proved by the I7 property test, not by a test named RT-05' },
  { id: 'RT-06', file: `${compile}/complete-review.property.test.ts`, mention: 'PR-13', gap: 'proved by the I8 property test, not by a test named RT-06' },
  { id: 'RT-07', file: `${compile}/fidelity.property.test.ts`, mention: 'PR-10', gap: 'proved by the I4 property test, not by a test named RT-07' },
  { id: 'RT-08', file: 'tests/redteam/rt-03-04-08-peers.spec.ts', mention: 'RT-08' },
  { id: 'RT-09', file: 'packages/core/test/cruse/oversized.test.ts', mention: 'RT-09', gap: 'the Steward lists a table as "not adapted", so there is no pagination of a 10k-row table to test (T-469)' },
  { id: 'RT-10', file: 'tests/redteam/rt-10-forged-record.spec.ts', mention: 'RT-10' },
];
