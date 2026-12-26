// The real hotel's pages for the tests of what EVERY shaped screen carries (b6b: trust-hotel.test.ts T-206, a11y-terms.test.ts T-240,
// section-headings.test.ts T-241). Spec to StepSpec to solver, as the shell does, in each of the three modes; and a render env with the hotel's
// copy, quote data and a canary in the vault. No browser, no model.
import { readFileSync } from 'node:fs';
import type { RenderEnv } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { loadSiteSpec } from '../../src/flow/site-spec';
import { buildStepSpec } from '../../src/flow/step-spec';
import { solve } from '../../src/layout/solver';
import type { Mode } from '../../src/shell/modes';
import { MODE_PLAIN, MODE_PRESET } from '../../src/shell/modes';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyKey, CopyTableFile, FlowStep, ScreenPlan, StepId } from '../../src/types';
import { engineCopy, hotelCopy } from '../flow/copy-tables';
import { hotelActions, hotelGraph } from '../flow/hotel';
import { derivedFor } from '../layout/fixtures';
import { LIVE_CATALOG } from '../layout/screen-fixtures';
import { glossary } from '../text/glossary';

export const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];
export const graph = hotelGraph();
/** The step kinds that are a screen of their own (the shell draws a page for them). */
export const SCREEN_KINDS = new Set(['collect', 'choose', 'review', 'info', 'result']);
export const screenSteps: readonly FlowStep[] = graph.steps.filter((s) => SCREEN_KINDS.has(s.kind));

const specJson: unknown = JSON.parse(readFileSync(new URL('../../../../sites/hotel/shapeshift-spec.json', import.meta.url), 'utf8'));
const effects = new Map(hotelActions.map((a) => [a.name, a.effect] as const));
const built = buildCopyTable({ ...engineCopy, ...hotelCopy } as unknown as CopyTableFile, { effects });
if (!built.ok) throw new Error(`hotel copy must build: ${built.errors.map((e) => e.detail).join('; ')}`);
export const table = built.table;
const hasCopy = (k: CopyKey): boolean => table.entries.has(k);
const loaded = loadSiteSpec(specJson, { graph, actions: hotelActions, hasCopy });
if (!loaded.ok) throw new Error(loaded.errors.map((e) => e.detail).join('; '));
const siteSpec = loaded.spec;

/** Every page of one step in one mode, as the solver cuts it (a split step has several). */
export function plansOf(stepId: string, mode: Mode): readonly ScreenPlan[] {
  const step = buildStepSpec(stepId as StepId, { graph, actions: hotelActions, copy: siteSpec, hasCopy });
  if (!step.ok) throw new Error(`${stepId}: ${step.errors.map((e) => e.detail).join('; ')}`);
  const solved = solve({ step: step.spec, derived: derivedFor(MODE_PRESET[mode], 200), catalog: LIVE_CATALOG, viewportHeightPx: 800 });
  if (!solved.ok) throw new Error(`${stepId} ${mode}: ${solved.reason}`);
  return solved.value.plans;
}

/** The guest the vault holds in the tests: values that must never reach a summary, an attribute or a prompt (R6). */
export const CANARY = { guestName: 'Canary Quillon 8f3a', guestEmail: 'canary.8f3a@example.test' } as const;
const PRICE_LEAVES = new Set(['roomCost', 'cleaningFee', 'total']);

/**
 * A render env for the review pages: the hotel's copy, the quote and the room in the data store, the canary in the vault, the shell's Help footer.
 * `pages`: every page of the step, as the shell would pass them so the share holds the whole review (`chrome.summary`); absent, this page only.
 */
export function reviewEnv(mode: Mode, pages?: readonly ScreenPlan[]): RenderEnv {
  const data = createDataStore();
  data.put('quote_stay' as never, { checkIn: '2027-03-14', nights: 2, guests: 2, roomCost: 8400, cleaningFee: 600, total: 9000 });
  data.put('get_room_details' as never, { id: 'garden', name: 'Garden room', cancellationTerm: 'T.nonRefundable' });
  return {
    copy: table,
    glossary,
    locale: 'en-IN',
    data,
    currencyOf: (leaf) => (PRICE_LEAVES.has(leaf) ? 'INR' : undefined),
    vault: { reveal: (k) => (Object.hasOwn(CANARY, k) ? CANARY[k as keyof typeof CANARY] : undefined) },
    plain: MODE_PLAIN[mode],
    chrome: { help: true, ...(pages === undefined ? {} : { summary: pages }) },
  };
}
