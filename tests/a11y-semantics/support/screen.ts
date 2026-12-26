/** One representative booking screen, drawn from every kind of control the catalog has, for the specs that look at a whole screen. */
import type { FixtureSpec } from '../../../packages/core/test/catalog/fixture/entry';

const items = (prefix: string): { value: string; label: string }[] => [1, 2, 3].map((n) => ({ value: `${prefix}${n}`, label: `${prefix} ${n}` }));

export const SCREEN: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your stay' } },
  { tag: 'p', text: 'Choose your dates and your room.' },
  { tag: 'ss-date', attrs: { label: 'Arrival day', name: 'arrival', hint: 'For example, 14 March', required: '' } },
  { tag: 'ss-stepper', attrs: { label: 'Nights', name: 'nights', value: '2', min: '1', max: '9', required: '' } },
  { tag: 'ss-text', attrs: { label: 'Your name', name: 'guest', required: '' } },
  { tag: 'ss-choice-list', attrs: { legend: 'Floor', name: 'floor' }, props: { items: items('Floor') } },
  {
    tag: 'ss-choice-cards', attrs: { 'heading-level': '2' },
    props: { items: [1, 2].map((n) => ({ value: `r${n}`, title: `Room ${n}`, lines: [`₹${n},200 a night`], button: `Choose room ${n}` })) },
  },
  { tag: 'ss-more-details', attrs: { text: '2 more details', count: '2' }, children: [{ tag: 'p', text: 'Cleaning fee ₹600.' }, { tag: 'p', text: 'Non-refundable.' }] },
  { tag: 'ss-button', attrs: { label: 'Continue' } },
  { tag: 'ss-status' },
];
