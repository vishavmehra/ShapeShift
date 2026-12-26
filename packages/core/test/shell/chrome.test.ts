// What the shell draws around the screens: "Step n of m" outside lean, Undo while the flow allows it, the Help
// footer on every screen (chrome.ts; A-042, A-081, WCAG 3.2.6). The renderer turns it into elements; here the shell's
// side is checked: what it hands to every screen, from the flow's own state and never from a model.
import { describe, expect, it } from 'vitest';
import { UNDO_LABEL_KEY } from '../../src/shell/chrome';
import { GUEST, enterStay, makeSite, toGuest } from './fake-site';

describe('chrome the shell hands to a screen', () => {
  it('lean: Help only (no count, no undo before a hold)', async () => {
    const t = await makeSite({ mode: 'lean' });
    expect(t.surface.last.io.chrome).toEqual({ help: true });
  });

  it('large-simple: "Step n of m" from the graph, advancing with the flow, and no Undo before a hold', async () => {
    const t = await makeSite({ mode: 'large-simple' });
    const first = t.surface.last.io.chrome;
    expect(first?.help).toBe(true);
    expect(first?.undo).toBeUndefined();
    expect(first?.progress?.n).toBe(1);
    await enterStay(t);
    expect(t.surface.last.io.chrome?.progress?.n).toBeGreaterThan(1);
    expect(t.surface.last.io.chrome?.progress?.m).toBe(first?.progress?.m);
  });

  it('offers Undo exactly while the flow would accept it: after the hold, before the booking, never on the result', async () => {
    const t = await makeSite({ mode: 'one-step' });
    await toGuest(t);
    expect(t.surface.last.io.chrome?.undo).toEqual({ label: UNDO_LABEL_KEY, action: 'release_hold' });
    await t.tap('$flow.next', { guestName: GUEST.guestName });
    await t.tap('$flow.continue', { guestEmail: GUEST.guestEmail });
    await t.tap('$flow.book_room');
    expect(t.at()).toBe('result');
    expect(t.surface.last.io.chrome?.undo).toBeUndefined();
    expect(t.surface.last.io.chrome?.progress).toBeUndefined(); // a result is not a step to get through
    expect(t.surface.last.io.chrome?.help).toBe(true);
  });

  it('Undo is an ordinary tap: it runs the write\'s undo through the same runner and dialog', async () => {
    const t = await makeSite({ mode: 'one-step' });
    await toGuest(t);
    const before = t.host.requests.length;
    await t.tap('$flow.release_hold');
    expect(t.engine.actions.ran.map((r) => r.name)).toContain('release_hold');
    expect(t.host.requests.length).toBe(before + 1); // the runtime's confirmation, not a shortcut (D-34)
    expect(t.engine.streamCalls).toEqual([]);
  });
});
