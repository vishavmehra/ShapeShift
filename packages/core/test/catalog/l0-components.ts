/**
 * The component L0 table (testing.md §1, §5): one row per catalog component with a screen it can be drawn in and
 * the suite that holds its own axe matrix and reflow checks (L0 checks 1 and 2). The cross-cutting checks 3 to 8
 * (keyboard path, target size, focus ring, accessible names, no content on hover, no motion or drag) run over
 * these rows in tests/one-step/l0-matrix.pw.ts. A component that has no row here and no entry in OWN_SUITE fails
 * l0-coverage.test.ts, so a new element cannot ship without them. Data only: no Node built-ins, no test calls.
 */
import type { FixtureSpec } from './fixture/entry';

const h1 = (text: string): FixtureSpec => ({ tag: 'ss-heading', attrs: { level: '1', text } });
const SUMMARY = 'I would like your help with this:\nCheck everything\nRoom: Garden room';

export interface L0Row {
  readonly tag: string;
  /** The suite with this component's own `axeMatrix` and `reflowMatrix` (checks 1 and 2). */
  readonly suite: string;
  readonly specs: readonly FixtureSpec[];
}

const C = 'packages/core/test/catalog';
const O = 'tests/one-step';

export const L0: readonly L0Row[] = [
  { tag: 'ss-heading', suite: `${C}/ss-heading.pw.ts`, specs: [h1('Your details'), { tag: 'ss-heading', attrs: { level: '2', text: 'Your stay' } }] },
  { tag: 'ss-text-block', suite: `${C}/ss-text-block.pw.ts`, specs: [h1('Your details'), { tag: 'ss-text-block', attrs: { text: 'We use this to confirm your booking.' } }] },
  { tag: 'ss-button', suite: `${C}/ss-button.pw.ts`, specs: [h1('Your details'), { tag: 'ss-button', attrs: { label: 'Continue', variant: 'primary' } }, { tag: 'ss-button', attrs: { label: 'Back' } }] },
  { tag: 'ss-text', suite: `${C}/ss-text.pw.ts`, specs: [h1('Your details'), { tag: 'ss-text', attrs: { label: 'Full name', name: 'n', required: '' } }, { tag: 'ss-text', attrs: { label: 'Email address', name: 'e', type: 'email' } }] },
  { tag: 'ss-stepper', suite: `${C}/ss-stepper.pw.ts`, specs: [h1('Your stay'), { tag: 'ss-stepper', attrs: { label: 'Number of nights', name: 'nights', value: '2', min: '1', max: '6', required: '' } }] },
  { tag: 'ss-date', suite: `${C}/ss-date.pw.ts`, specs: [h1('Your dates'), { tag: 'ss-date', attrs: { label: 'Arrival date', name: 'arrival', value: '2027-03-14', min: '2027-01-01', max: '2028-12-31' } }] },
  {
    tag: 'ss-choice-list',
    suite: `${C}/ss-choice-list.pw.ts`,
    specs: [h1('Choose a room'), { tag: 'ss-choice-list', attrs: { legend: 'Room', name: 'room' }, props: { items: [{ value: 'garden', label: 'Garden room' }, { value: 'sea', label: 'Sea view room' }] } }],
  },
  {
    tag: 'ss-choice-cards',
    suite: `${C}/ss-choice-cards.pw.ts`,
    specs: [
      h1('Two rooms are free'),
      { tag: 'ss-choice-cards', props: { items: [{ value: 'garden', title: 'Garden room', lines: ['4,200 rupees a night.'], button: 'Choose Garden room' }, { value: 'sea', title: 'Sea view room', lines: ['5,800 rupees a night.'], button: 'Choose Sea view room' }] } },
    ],
  },
  {
    tag: 'ss-review',
    suite: `${C}/ss-review.pw.ts`,
    specs: [
      { tag: 'ss-review', attrs: { heading: 'Check everything' }, props: { groups: [{ id: 'stay', label: 'Your stay', lines: [{ term: 'Room', value: 'Garden room' }, { term: 'Total', value: '₹9,000' }], changeLabel: 'Change Your stay' }] } },
      { tag: 'ss-button', attrs: { label: 'Book Garden room', variant: 'primary' } },
    ],
  },
  { tag: 'ss-more-details', suite: `${C}/ss-more-details.pw.ts`, specs: [h1('Garden room'), { tag: 'ss-more-details', attrs: { text: '2 more details', count: '2' }, children: [{ tag: 'p', text: 'Cleaning fee ₹600.' }, { tag: 'p', text: 'Non-refundable.' }] }] },
  { tag: 'ss-status', suite: `${C}/ss-status.pw.ts`, specs: [h1('Your details'), { tag: 'ss-status' }] },
  { tag: 'ss-error-summary', suite: `${C}/ss-error-summary.pw.ts`, specs: [h1('Your details'), { tag: 'ss-error-summary', attrs: { heading: 'There is a problem' }, props: { items: [{ field: 'n', text: 'Enter your full name.' }] } }, { tag: 'ss-text', attrs: { id: 'n', label: 'Full name', name: 'n', error: 'Enter your full name.' } }] },
  { tag: 'ss-mode-switch', suite: `${C}/ss-mode-switch.pw.ts`, specs: [h1('How should this look?'), { tag: 'ss-mode-switch', attrs: { value: 'large-simple' } }] },
  { tag: 'ss-progress', suite: `${O}/ss-progress.pw.ts`, specs: [h1('How many nights?'), { tag: 'ss-progress', attrs: { text: 'Step 2 of 7' } }] },
  { tag: 'ss-undo', suite: `${O}/ss-undo.pw.ts`, specs: [h1('Your details'), { tag: 'ss-undo', attrs: { label: 'Undo', action: 'release_hold' } }] },
  {
    tag: 'ss-help',
    suite: `${O}/ss-help.pw.ts`,
    specs: [
      h1('Check everything'),
      { tag: 'ss-help', attrs: { label: 'Help', text: 'Not sure? Ask someone you trust.' }, children: [{ tag: 'ss-trust', attrs: { label: 'Ask someone I trust', 'copy-label': 'Copy', 'area-label': 'A summary you can send to someone you trust', copied: 'Copied.' }, props: { summary: SUMMARY } }] },
    ],
  },
  {
    tag: 'ss-chart',
    suite: `${O}/ss-chart.pw.ts`,
    specs: [
      h1('Rooms taken this month'),
      { tag: 'ss-chart', attrs: { caption: 'Rooms taken by week', category: 'Week' }, props: { data: { labels: ['Week 1', 'Week 2', 'Week 3'], series: [{ name: 'Garden room', values: [4, 6, 3] }, { name: 'Sea view room', values: [2, 5, 7] }] } } },
    ],
  },
];

/** Elements with their own suite and a set-up the table cannot express (a dialog to open, a device to stub, a flow to run). */
export const OWN_SUITE: Readonly<Record<string, string>> = {
  'ss-trust': `${O}/ss-help.pw.ts`, // drawn inside ss-help
  'ss-dialog-presenter': `${C}/ss-dialog-presenter.pw.ts`,
  'ss-why': `${C}/ss-why.pw.ts`,
  'ss-why-screen': 'tests/onboarding', // the dialog: onboarding.pw.ts opens it and axe.pw.ts scans it (state 'why')
  'ss-speak-toggle': 'tests/speech/speak-toggle.pw.ts',
  'ss-calibrate': 'tests/onboarding',
  'ss-onboard': 'tests/onboarding',
  'ss-preferences': 'tests/onboarding',
  'ss-log': 'tests/concierge',
  'ss-personalise-button': 'tests/onboarding',
};
