// What a tap may carry: numbers arrive from inputs as text and become numbers only for the fields the
// action takes as numbers; anything else that is not a finite number is refused, never sent.
import { describe, expect, it } from 'vitest';
import { STAY, makeSite } from './fake-site';

describe('numeric answers', () => {
  it('a number typed as text reaches the action as a number', async () => {
    const t = await makeSite();
    await t.tap('$flow.continue', { checkIn: STAY.checkIn });
    await t.tap('$flow.continue', { nights: '2' });
    await t.tap('$flow.continue', { guests: '2' });
    const search = t.engine.actions.ran.find((r) => r.name === 'search_rooms');
    expect(search?.args).toEqual({ checkIn: STAY.checkIn, nights: 2, guests: 2 });
  });

  it('text that is not a finite number is not an answer: the visitor stays on the step and nothing runs', async () => {
    const t = await makeSite();
    await t.tap('$flow.continue', { checkIn: STAY.checkIn });
    await t.tap('$flow.continue', { nights: 'two' });
    expect(t.at()).toBe('nights');
    await t.tap('$flow.continue', { nights: 'Infinity' });
    expect(t.at()).toBe('nights');
    expect(t.engine.actions.ran).toHaveLength(0);
    expect(t.failures).toEqual([]);
  });
});

describe('what a screen is given', () => {
  it('the derived presentation and the plain-wording flag follow the mode', async () => {
    const lean = await makeSite({ mode: 'lean' });
    const simple = await makeSite({ mode: 'large-simple' });
    expect(lean.surface.last.io.plain).toBe(false);
    expect(simple.surface.last.io.plain).toBe(true);
    expect(simple.surface.last.io.derived.tokens.targetPx).toBeGreaterThan(lean.surface.last.io.derived.tokens.targetPx);
  });
});
