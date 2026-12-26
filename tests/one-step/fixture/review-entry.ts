/**
 * Test-only bundle entry (never shipped): the real renderer, in the page, over a review plan whose guest lines are
 * `$vault.<field>` pointers (D-111). It draws the tree and mounts it, so the test can look at the real DOM: the
 * name and email are on their rows, and nowhere else. The vault stand-in is a plain reader; the real vault is
 * proven in test/vault and test/shell/vault-review.test.ts.
 */
import { mount, renderPlan } from '../../../packages/core/src/compile/render';
import { createDataStore } from '../../../packages/core/src/data/store';
import { buildCopyTable } from '../../../packages/core/src/text/tables';
import type { BindingPath, CopyKey, CopyTableFile, ScreenPlan } from '../../../packages/core/src/types';

const key = (k: string): CopyKey => k as CopyKey;
const file = {
  meta: { locale: 'en-IN', version: 1 },
  'review.title': { text: 'Check everything', noModel: true },
  'review.group.stay': { text: 'Your stay', noModel: true },
  'review.group.guest': { text: 'Guest details', noModel: true },
  'review.room': { text: 'Room', noModel: true },
  'review.name': { text: 'Name', noModel: true },
  'review.email': { text: 'Email', noModel: true },
  'review.room.value': { text: 'Garden room', noModel: true },
  'action.change.label': { text: 'Change', boundTo: 'change' },
  'action.change.group.label': { text: 'Change ⟦P1⟧', params: ['group'], boundTo: 'change' },
  'action.book.label': { text: 'Book Garden room', boundTo: 'book_room', noModel: true },
} as unknown as CopyTableFile;
const built = buildCopyTable(file);
if (!built.ok) throw new Error('review fixture table must build');

const plan: ScreenPlan = {
  v: 2,
  catalog: '0.4.0' as ScreenPlan['catalog'],
  step: 'review' as ScreenPlan['step'],
  class: 'large-simple' as ScreenPlan['class'],
  nodes: [
    {
      c: 'ss-review',
      text: key('review.title'),
      groups: [
        { id: 'stay', label: key('review.group.stay'), lines: [{ term: key('review.room'), value: key('review.room.value') }] },
        {
          id: 'guest',
          label: key('review.group.guest'),
          lines: [
            { term: key('review.name'), value: '$vault.guestName' as BindingPath },
            { term: key('review.email'), value: '$vault.guestEmail' as BindingPath },
          ],
          change: { label: key('action.change.label'), action: '$flow.change' as BindingPath },
        },
      ],
    },
    { c: 'ss-button', label: key('action.book.label'), variant: 'primary', bind: { action: '$flow.continue' as BindingPath } },
  ] as unknown as ScreenPlan['nodes'],
  moreDetails: [],
  source: 'live',
};

export interface ReviewDraw {
  /** Draws the review with this guest and mounts it into #ss-fixture-root; returns the plan's JSON text, for the privacy check. */
  draw(guest: { name: string; email: string }): string;
}

declare global {
  interface Window {
    ssReview: ReviewDraw;
  }
}

window.ssReview = {
  draw(guest) {
    const values: Record<string, string> = { guestName: guest.name, guestEmail: guest.email };
    const r = renderPlan(plan, {
      copy: built.ok ? built.table : (undefined as never),
      glossary: { version: 1, names: {}, locked: {} } as never,
      locale: 'en-IN',
      data: createDataStore(),
      currencyOf: () => undefined,
      vault: { reveal: (k: string) => values[k] },
    });
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    const root = document.getElementById('ss-fixture-root');
    if (root === null) throw new Error('fixture root is missing');
    const screen = mount(document, r.value);
    screen.setAttribute('data-ss-screen', '');
    root.replaceChildren(screen);
    return JSON.stringify(plan);
  },
};
