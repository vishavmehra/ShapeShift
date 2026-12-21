// S2: the dialog lives in <body>, outside the render root, so it must be given the mode's target size and
// text scale or its buttons stay at the 44 px floor inside a screen whose buttons are 64 px.
import { describe, expect, it } from 'vitest';
import { makeSite, toReview } from './fake-site';

const target = (t: Awaited<ReturnType<typeof makeSite>>): string | undefined => t.host.element.styles.get('--ss-target');

describe('the dialog gets the look of the mode', () => {
  it('large-simple: the dialog element carries the same target size as the screen', async () => {
    const t = await makeSite({ mode: 'large-simple' });
    await toReview(t); // the hold's dialog has been shown
    expect(t.host.element.attrs.get('data-ss-mode')).toBe('large-simple');
    expect(target(t)).toBe(t.surface.styles.get('--ss-target'));
    expect(Number.parseInt(target(t) ?? '0', 10)).toBeGreaterThanOrEqual(64);
  });

  it('lean: the baseline size', async () => {
    const t = await makeSite({ mode: 'lean' });
    await toReview(t);
    expect(t.host.element.attrs.get('data-ss-mode')).toBe('lean');
    expect(target(t)).toBe(t.surface.styles.get('--ss-target'));
  });

  it('after a mode switch the next dialog has the new look', async () => {
    const t = await makeSite({ mode: 'lean' });
    await toReview(t);
    await t.site.setMode('one-step');
    await t.tap('$flow.book_room');
    expect(t.host.element.attrs.get('data-ss-mode')).toBe('one-step');
    expect(target(t)).toBe(t.surface.styles.get('--ss-target'));
  });

  it('only the look goes to the dialog: no language or direction of the screen', async () => {
    const t = await makeSite({ mode: 'large-simple' });
    await toReview(t);
    expect(t.host.element.attrs.has('lang')).toBe(false);
    expect(t.host.element.attrs.has('dir')).toBe(false);
  });
});
