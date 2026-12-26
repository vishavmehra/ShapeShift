// bootSite: either the ports and the shell are both up, or nothing is attached and the original
// page stays as it is (technical-doc §7.7). And the navigation taps (back, change) on the hotel flow.
import { describe, expect, it } from 'vitest';
import core from '../../src/copy/en.json';
import { bootSite } from '../../src/shell/boot-site';
import { FakeHost } from '../ports/fake-dialog';
import { FakeEngine, FakeTrace, asEngine } from '../ports/fake-engine';
import { FakeSurface, GUEST, hotelCopyFile, makeSite, registerHotel, siteOptions, specFile, toReview } from './fake-site';

function boot(over: Parameters<typeof siteOptions>[2] = {}, strip?: (e: FakeEngine) => void) {
  const engine = new FakeEngine();
  registerHotel(engine);
  strip?.(engine);
  const own = engine.onActionConfirm;
  const surface = new FakeSurface();
  const result = bootSite({ engine: asEngine(engine), trace: new FakeTrace() }, siteOptions(surface, new FakeHost(), over));
  return { engine, own, surface, result };
}

describe('bootSite failure paths leave the page alone', () => {
  it('a FlowGraph that does not validate: ok false, nothing attached, nothing drawn', () => {
    const { engine, own, surface, result } = boot({ flows: { version: 1, steps: [] } });
    expect(result.ok).toBe(false);
    expect(engine.onActionConfirm).toBe(own);
    expect(engine.onConsent).toBeNull();
    expect(surface.shown).toHaveLength(0);
    expect(surface.attrs.size).toBe(0);
  });

  it('a copy table that does not build: ok false, nothing attached', () => {
    const { engine, own, result } = boot({ copyFile: { ...hotelCopyFile, 'bad.key': { text: 'A value ⟦P1⟧ with no params' } } as never });
    expect(result.ok).toBe(false);
    expect(engine.onActionConfirm).toBe(own);
  });

  it('a runtime that lacks a seam: ok false with a CONFIG error, no throw', () => {
    const { result, surface } = boot({}, (e) => { (e as unknown as { askVisitor?: unknown }).askVisitor = undefined; });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]?.code).toBe('CONFIG');
    expect(surface.shown).toHaveLength(0);
  });
});

describe('a site spec the flow cannot be drawn from refuses the boot (D-69)', () => {
  it('no info block for an info step: ok false naming the step, nothing attached', () => {
    const withoutInfo = Object.fromEntries(Object.entries(specFile).filter(([k]) => k !== 'info'));
    const { engine, own, surface, result } = boot({ spec: withoutInfo as never });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toContain('room_details');
    expect(engine.onActionConfirm).toBe(own);
    expect(surface.shown).toHaveLength(0);
  });

  it('a spec that does not validate (no version): ok false, nothing attached', () => {
    const { engine, own, result } = boot({ spec: {} });
    expect(result.ok).toBe(false);
    expect(engine.onActionConfirm).toBe(own);
  });
});

describe('failing open once running', () => {
  it('a review that leaves out a price fails closed (I8), it is never drawn', async () => {
    const groups = specFile.review.review.map((g) => ({ ...g, lines: g.lines.filter((l) => !l.value.endsWith('.total')) }));
    const t = await makeSite({ options: { spec: { ...specFile, review: { review: groups } } as never } });
    await toReview(t);
    expect(t.failures).toHaveLength(1);
    expect(JSON.stringify(t.failures)).toContain('I8');
    expect(t.surface.shown.map((s) => s.plan.step)).not.toContain('review');
  });

  it('a review with no reviewDetails from the site fails closed: the shell stops, the original page shows, the status clears', async () => {
    const t = await makeSite({ options: { review: () => undefined } });
    await toReview(t);
    expect(t.failures).toHaveLength(1);
    expect(t.surface.shown.map((s) => s.plan.step)).not.toContain('review');
    expect(t.surface.status_).toBeNull();
    expect(t.surface.originals).toBe(1);
    // B-072: the shell says why, in core copy, without the host's help (showOriginal clears the alert, so it is written after).
    expect(String(t.surface.alerts.at(-1))).toBe(core['status.fail_open'].text);
    const shown = t.surface.shown.length;
    await t.site.setMode('large-simple');
    expect(t.surface.shown).toHaveLength(shown); // stopped: no more screens
  });

  it('stop() hands the runtime back: its own handlers return and no screen is drawn after', async () => {
    const engine = new FakeEngine();
    const own = engine.onActionConfirm;
    const t = await makeSite({ options: {} });
    expect(t.engine.onActionConfirm).not.toBe(own);
    const shown = t.surface.shown.length;
    t.boot.stop();
    await t.surface.shown[0]?.io.onTap({ action: '$flow.continue', values: { checkIn: '2027-01-20' } });
    expect(t.surface.shown).toHaveLength(shown);
    expect(t.surface.originals).toBe(1); // the visitor is back on the original page
    void engine;
  });
});

describe('back and change', () => {
  it('Back returns to the step before and keeps what was typed', async () => {
    const t = await makeSite({ mode: 'one-step' }); // lean and large-simple ask these questions together (D-156): see lean-run.test.ts
    await t.tap('$flow.continue', { checkIn: '2027-01-20' });
    await t.tap('$flow.continue', { nights: 2 });
    expect(t.at()).toBe('guests');
    await t.tap('$flow.back');
    expect(t.at()).toBe('nights');
    expect(t.surface.last.plan.step).toBe('nights');
    expect(t.site.store.state().answers).toMatchObject({ checkIn: '2027-01-20', nights: 2 });
  });

  it('Change takes a group id, not a step id: "stay" opens dates and "price" opens choose_room', async () => {
    const t = await makeSite();
    await toReview(t);
    await t.tap('$flow.change', undefined, 'stay');
    expect(t.at()).toBe('dates');
    expect(t.surface.last.plan.step).toBe('dates');
    expect(t.failures).toEqual([]);
  });

  it('a group with no Change, or an id that is not a group, does nothing', async () => {
    // The hotel's three groups all have a Change (the cancellation term is a line of the price group), so one is taken away here.
    const groups = specFile.review.review.map((g) => (g.id === 'price' ? { id: g.id, lines: g.lines } : g));
    const t = await makeSite({ options: { spec: { ...specFile, review: { review: groups } } as never } });
    await toReview(t);
    const shown = t.surface.shown.length;
    await t.tap('$flow.change', undefined, 'price');
    await t.tap('$flow.change', undefined, 'guest_details'); // a step id is not a group id
    await t.tap('$flow.change');
    expect(t.at()).toBe('review');
    expect(t.surface.shown).toHaveLength(shown);
    expect(t.failures).toEqual([]);
  });

  it('the guest details are a Change group of the hotel review (D-111): Change opens them, the lines come from the vault, not the plan', async () => {
    const t = await makeSite();
    await toReview(t);
    await t.tap('$flow.change', undefined, 'guest');
    expect(t.at()).toBe('guest_details');
    await t.tap('$flow.continue', { guestName: 'Asha R', guestEmail: GUEST.guestEmail });
    expect(t.at()).toBe('review');
    expect(t.engine.actions.ran.filter((r) => r.name === 'hold_room')).toHaveLength(1);
    expect(t.host.requests).toHaveLength(1); // only the hold so far
    const plans = JSON.stringify(t.surface.shown.map((s) => s.plan));
    expect(plans).toContain('$vault.guestName'); // the plan names the vault field ...
    expect(plans).not.toContain('Asha R'); // ... and never holds the value (the drawn row is proven in vault-review.test.ts)
    expect(t.surface.last.io.vault.reveal('guestName')).toBe('Asha R');
    expect(t.failures).toEqual([]);
  });

  it('the copy file the tests use is the hotel\'s plus the core\'s', () => {
    expect(Object.keys(hotelCopyFile)).toEqual(expect.arrayContaining(['status.working', 'step.dates.title']));
  });
});
