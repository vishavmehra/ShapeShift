// The mode switch (gate G6): preset, derive, tokens on the render root, and the current step built
// again for the new class, with the visitor's answers kept. A fake Surface stands in for the
// renderer, so "focus moves to the h1" is what the Surface contract promises on every `show`; the
// real focus is proven where the renderer lands (tests/e2e).
import { describe, expect, it } from 'vitest';
import { applyTokens, deriveFor, MODE_PRESET, type Mode } from '../../src/shell/modes';
import { FakeSurface, GUEST, macrotask, makeSite, toReview } from './fake-site';

const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];
const px = (s: FakeSurface): number => Number.parseFloat(s.styles.get('--ss-target') ?? 'NaN');

describe('deriveFor and applyTokens', () => {
  it('each mode derives its own structural class and a bigger target for large-simple', () => {
    const [lean, large, one] = MODES.map((m) => deriveFor(m));
    expect([lean?.classId, large?.classId, one?.classId]).toEqual(['C1', 'C3', 'C6']);
    expect(large!.tokens.targetPx).toBeGreaterThan(lean!.tokens.targetPx);
  });

  it('every mode has a preset, and presets are never mixed up between modes', () => {
    expect(new Set(MODES.map((m) => MODE_PRESET[m])).size).toBe(3);
  });

  it('writes mode, language, direction and size on the root, and high contrast only when asked', () => {
    const s = new FakeSurface();
    const base = deriveFor('lean');
    applyTokens(s.root, 'lean', base);
    expect(s.attrs.get('data-ss-mode')).toBe('lean');
    expect(s.attrs.get('lang')).toBe(base.tokens.locale);
    expect(s.attrs.has('data-ss-theme')).toBe(false);
    applyTokens(s.root, 'lean', { ...base, tokens: { ...base.tokens, contrast: 'high' } });
    expect(s.attrs.get('data-ss-theme')).toBe('high-contrast');
    applyTokens(s.root, 'lean', base);
    expect(s.attrs.has('data-ss-theme')).toBe(false);
  });
});

describe('switching mode in the middle of a booking', () => {
  it('re-solves the current step for the new class, keeps the answers, and finishes in the new mode', async () => {
    const t = await makeSite({ mode: 'lean' });
    await t.tap('$flow.continue', { checkIn: '2027-01-20', nights: 2, guests: 1 });
    expect(t.at()).toBe('choose_room');
    const shown = t.surface.shown.length;
    const leanPx = px(t.surface);
    const leanClass = t.surface.last.plan.class;

    await t.site.setMode('large-simple');

    expect(t.surface.attrs.get('data-ss-mode')).toBe('large-simple');
    expect(px(t.surface)).toBeGreaterThan(leanPx);
    expect(t.site.mode()).toBe('large-simple');
    expect(t.surface.shown).toHaveLength(shown + 1); // one new `show`, which is where focus goes to the h1
    expect(t.surface.last.plan.step).toBe('choose_room');
    expect(t.surface.last.plan.class).not.toBe(leanClass);
    expect(t.site.store.state().answers).toMatchObject({ checkIn: '2027-01-20', nights: 2, guests: 1 });
    const changed = t.site.store.events().filter((e) => e.type === 'ModeChanged');
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ preset: MODE_PRESET['large-simple'] });

    await t.tap('$flow.choose', { room: 'garden' });
    await t.tap('$flow.hold_room');
    await t.tap('$flow.continue', { ...GUEST });
    await t.tap('$flow.book_room');
    expect(t.at()).toBe('result');
    expect(t.surface.shown.at(-1)?.plan.class).toBe('C3');
    expect(t.engine.streamCalls).toEqual([]); // a mode switch is no reason to call a model (R2)
    expect(t.failures).toEqual([]);
  });

  it('can go to one-step and back to lean, and the root ends as it began', async () => {
    const t = await makeSite({ mode: 'lean' });
    const start = [...t.surface.attrs].sort().join('|');
    const startPx = px(t.surface);
    await t.site.setMode('one-step');
    expect(t.surface.attrs.get('data-ss-mode')).toBe('one-step');
    await t.site.setMode('lean');
    expect([...t.surface.attrs].sort().join('|')).toBe(start);
    expect(px(t.surface)).toBe(startPx);
  });

  it('measured needs given to setMode reach this and every later render; the answers stay and the language follows', async () => {
    const t = await makeSite({ mode: 'lean' });
    await t.tap('$flow.continue', { checkIn: '2027-01-20', nights: 2, guests: 1 });
    const before = Number.parseFloat(t.surface.styles.get('--ss-text-scale') ?? 'NaN');
    await t.site.setMode('lean', { 'presentation.text_scale': { value: 2, src: 'user' }, 'language.read': { value: 'hi-IN', src: 'user' } });
    expect(Number.parseFloat(t.surface.styles.get('--ss-text-scale') ?? 'NaN')).toBeGreaterThan(before);
    expect(t.surface.attrs.get('lang')).toBe('hi-IN');
    expect(t.site.locale()).toBe('hi-IN');
    expect(t.site.store.state().answers).toMatchObject({ checkIn: '2027-01-20', nights: 2, guests: 1 });
    await t.site.setMode('large-simple'); // no needs this time: the earlier ones stay
    expect(t.surface.attrs.get('lang')).toBe('hi-IN');
    expect(Number.parseFloat(t.surface.styles.get('--ss-text-scale') ?? 'NaN')).toBeGreaterThan(before);
  });

  it('on the review it shows the review again and does not touch the booking', async () => {
    const t = await makeSite({ mode: 'lean' });
    await toReview(t);
    const dialogs = t.host.requests.length;
    await t.site.setMode('one-step');
    expect(t.at()).toBe('review');
    expect(t.surface.last.plan.step).toBe('review');
    expect(t.host.requests).toHaveLength(dialogs);
    expect(t.engine.actions.ran.map((r) => r.name)).not.toContain('book_room');
  });

  it('does not draw a screen for a step that has none (a switch while an action runs keeps the old screen)', async () => {
    const t = await makeSite({ mode: 'lean' });
    // park the flow on the hold: the action is asked, the visitor has not answered yet
    await t.tap('$flow.continue', { checkIn: '2027-01-20', nights: 2, guests: 1 });
    await t.tap('$flow.choose', { room: 'garden' });
    let answer!: (d: 'accept' | 'decline') => void;
    t.host.answer = () => 'accept';
    const gate = new Promise<'accept' | 'decline'>((r) => (answer = r));
    t.host.present = () => gate;
    const holding = t.surface.last.io.onTap({ action: '$flow.hold_room' });
    await macrotask();
    const shown = t.surface.shown.length;
    await t.site.setMode('large-simple');
    expect(t.surface.shown).toHaveLength(shown); // the hold step has no screen of its own
    answer('accept');
    await holding;
    await t.site.idle();
    expect(t.at()).toBe('guest_details');
    expect(t.surface.last.plan.step).toBe('guest_details');
    expect(t.surface.last.plan.class).toBe('C3');
  });
});
