// T-721, T-768: the mode's look is written on the page's root element as well as on the render root, so what sits outside the render
// root (the control strips, the site's assistant panel) follows the visitor's mode. It is the same five writes, and no profile value.
import { describe, expect, it } from 'vitest';
import { clearLook } from '../../src/shell/modes';
import { makeSite } from './fake-site';

describe('the look on the page root', () => {
  it('is written at start and again on a mode switch, the same as on the render root', async () => {
    const t = await makeSite({ mode: 'lean' });
    const { attrs, styles, pageAttrs, pageStyles } = t.surface;
    expect(pageAttrs.get('data-ss-mode')).toBe('lean');
    for (const k of ['data-ss-mode', 'data-ss-motion', 'data-ss-theme']) expect(pageAttrs.get(k)).toBe(attrs.get(k));
    for (const k of ['--ss-target', '--ss-text-scale']) expect(pageStyles.get(k)).toBe(styles.get(k));
    await t.site.setMode('large-simple');
    expect(pageAttrs.get('data-ss-mode')).toBe('large-simple');
    expect(pageStyles.get('--ss-target')).toBe(styles.get('--ss-target'));
    expect(Number.parseFloat(pageStyles.get('--ss-target') ?? '0')).toBeGreaterThanOrEqual(64);
  });

  it('writes nothing but the mode and the four tokens (R6: no profile, no ability value beyond the size the mode already writes)', async () => {
    const t = await makeSite({ mode: 'one-step' });
    expect([...t.surface.pageAttrs.keys()].sort()).toEqual(['data-ss-mode', 'data-ss-motion']); // high contrast is a theme only when the preset says so
    expect([...t.surface.pageStyles.keys()].sort()).toEqual(['--ss-target', '--ss-text-scale']);
  });

  it('clearLook takes off exactly what applyLook wrote', async () => {
    const t = await makeSite({ mode: 'large-simple' });
    clearLook(t.surface.page);
    expect(t.surface.pageAttrs.size).toBe(0);
    expect(t.surface.pageStyles.size).toBe(0);
  });
});
