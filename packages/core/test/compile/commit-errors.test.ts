// After a failed submit the committer puts each message on its field and gives the error summary its
// entries (which moves focus to the summary heading); with nothing to show, focus goes to the h1 as for
// any new screen. DOM-free fakes: the real elements are proven in the catalog and render browser suites.
import { describe, expect, it, vi } from 'vitest';
import { createCommitter } from '../../src/compile/commit';
import { showFieldErrors } from '../../src/compile/commit-errors';
import type { MountedScreen } from '../../src/compile/render/mount';

class FakeField {
  readonly attrs = new Map<string, string>();
  constructor(readonly id: string, readonly controlId?: string) {}
  setAttribute(n: string, v: string): void {
    this.attrs.set(n, v);
  }
}
class FakeSummary {
  items: unknown = undefined;
}

/** A parent that answers the two selectors the helper uses. */
function fakeRoot(fields: Record<string, FakeField>, summary?: FakeSummary) {
  return {
    querySelector: (sel: string) => {
      const m = /^\[data-ss-field="(.+)"\]$/.exec(sel);
      if (m !== null) return fields[m[1] ?? ''] ?? null;
      return sel === 'ss-error-summary' ? (summary ?? null) : null;
    },
  } as unknown as ParentNode;
}

describe('showFieldErrors', () => {
  it('sets the message on each field and lists them in the summary, linking to the control when there is one', () => {
    const name = new FakeField('f-name', 'f-name-input');
    const email = new FakeField('f-email');
    const summary = new FakeSummary();
    const shown = showFieldErrors(fakeRoot({ guestName: name, guestEmail: email }, summary), [
      { field: 'guestName', text: 'Enter your name.' },
      { field: 'guestEmail', text: 'Enter your email.' },
    ]);
    expect(shown).toBe(true);
    expect(name.attrs.get('error')).toBe('Enter your name.');
    expect(email.attrs.get('error')).toBe('Enter your email.');
    expect(summary.items).toEqual([
      { text: 'Enter your name.', field: 'f-name-input' },
      { text: 'Enter your email.', field: 'f-email' },
    ]);
  });

  it('skips a field that is not on the screen; with none left it shows nothing and leaves the summary alone', () => {
    const summary = new FakeSummary();
    expect(showFieldErrors(fakeRoot({}, summary), [{ field: 'ghost', text: 'x' }])).toBe(false);
    expect(summary.items).toBeUndefined();
  });

  it('with no summary on the screen the fields still carry their messages, and it reports that nothing took focus', () => {
    const f = new FakeField('f');
    expect(showFieldErrors(fakeRoot({ a: f }), [{ field: 'a', text: 'Missing.' }])).toBe(false);
    expect(f.attrs.get('error')).toBe('Missing.');
  });
});

describe('commit with errors', () => {
  function setup(opts: { summary: boolean; button?: { focus: () => void } }) {
    const h1 = { focus: vi.fn(), hasAttribute: () => true, setAttribute: vi.fn(), addEventListener: vi.fn() };
    const summary = new FakeSummary();
    const field = new FakeField('f');
    const base = fakeRoot({ guestName: field }, opts.summary ? summary : undefined);
    const inner = {
      querySelector: (sel: string) => (sel === 'ss-button[data-ss-action="extend"] button' ? (opts.button ?? null) : base.querySelector(sel)),
      querySelectorAll: (sel: string) => (sel === 'h1' ? [h1] : []),
    };
    const screen = { root: inner, heading: { querySelectorAll: (sel: string) => (sel === 'h1' ? [h1] : []) }, status: {} } as unknown as MountedScreen;
    const target = { childNodes: [], hidden: true, replaceChildren: vi.fn() };
    const committer = createCommitter({ root: target as unknown as HTMLElement, original: { hidden: false, querySelector: () => null } as unknown as HTMLElement });
    return { committer, screen, h1, summary, field };
  }

  it('a failed submit: the summary gets its entries, and the h1 is not focused as well', () => {
    const t = setup({ summary: true });
    expect(t.committer.commit(t.screen, 1, [{ field: 'guestName', text: 'Enter your name.' }])).toBe('committed');
    expect(t.summary.items).toEqual([{ text: 'Enter your name.', field: 'f' }]);
    expect(t.h1.focus).not.toHaveBeenCalled();
  });

  it('a new screen: the h1 is focused, as before', () => {
    const t = setup({ summary: true });
    t.committer.commit(t.screen, 1);
    expect(t.h1.focus).toHaveBeenCalledTimes(1);
    expect(t.summary.items).toBeUndefined();
  });

  it('errors that cannot be shown fall back to the h1, so focus is never lost', () => {
    const t = setup({ summary: false });
    t.committer.commit(t.screen, 1, [{ field: 'guestName', text: 'Enter your name.' }]);
    expect(t.h1.focus).toHaveBeenCalledTimes(1);
  });
});

describe('commit that keeps focus on a control (More time, D-145b)', () => {
  const setupWith = (button: { focus: () => void } | undefined) => {
    const h1 = { focus: vi.fn(), hasAttribute: () => true, setAttribute: vi.fn(), addEventListener: vi.fn() };
    const inner = {
      querySelector: (sel: string) => (sel === 'ss-button[data-ss-action="extend"] button' ? (button ?? null) : null),
      querySelectorAll: (sel: string) => (sel === 'h1' ? [h1] : []),
    };
    const screen = { root: inner, heading: { querySelectorAll: (sel: string) => (sel === 'h1' ? [h1] : []) }, status: {} } as unknown as MountedScreen;
    const target = { childNodes: [], hidden: true, replaceChildren: vi.fn() };
    const committer = createCommitter({ root: target as unknown as HTMLElement, original: { hidden: false, querySelector: () => null } as unknown as HTMLElement });
    return { committer, screen, h1 };
  };

  it('focus goes to the control bound to that action, not to the h1', () => {
    const button = { focus: vi.fn() };
    const t = setupWith(button);
    expect(t.committer.commit(t.screen, 1, undefined, 'extend')).toBe('committed');
    expect(button.focus).toHaveBeenCalledTimes(1);
    expect(t.h1.focus).not.toHaveBeenCalled();
  });

  it('the control is gone from the new screen: focus falls back to the h1, so it is never lost', () => {
    const t = setupWith(undefined);
    t.committer.commit(t.screen, 1, undefined, 'extend');
    expect(t.h1.focus).toHaveBeenCalledTimes(1);
  });

  it('without the option nothing changes: the h1 takes focus', () => {
    const button = { focus: vi.fn() };
    const t = setupWith(button);
    t.committer.commit(t.screen, 1);
    expect(button.focus).not.toHaveBeenCalled();
    expect(t.h1.focus).toHaveBeenCalledTimes(1);
  });

  it('a stale generation touches nothing', () => {
    const button = { focus: vi.fn() };
    const t = setupWith(button);
    t.committer.commit(t.screen, 2);
    expect(t.committer.commit(t.screen, 1, undefined, 'extend')).toBe('stale');
    expect(button.focus).not.toHaveBeenCalled();
  });
});
