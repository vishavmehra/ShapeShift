// "Why this screen": the report names the plan and nothing about the visitor. It carries no profile field, no measured ability
// value, no answer and nothing from the page (R6), whatever the screen held; before any screen it is a defined "none yet" report.
// With the layout half (buildLayoutWhy) it also carries the size and chunk limit the layout used, which the screen shows.
import { afterEach, describe, expect, it } from 'vitest';
import { planHash } from '../../../src/compile/plan-hash';
import type { ScreenShown } from '../../../src/shell/extensions';
import { whyExtension, whyReport } from '../../../src/shell/ext/why';
import type { ScreenPlan } from '../../../src/types';

/** The only keys a shown report may have. A new key must be argued into this list. */
const ALLOWED = ['ability', 'audit', 'bindings', 'catalogHash', 'classId', 'hiddenDetails', 'layout', 'planHash', 'planSource', 'preset', 'shown'];
const CATALOG = 'a'.repeat(64);

const plan = (step: string, over: Record<string, unknown> = {}): ScreenPlan =>
  ({ v: 1, catalog: '1', step, class: 'C3', nodes: [], moreDetails: [{ path: 'room.view' }, { path: 'room.size' }], source: 'shipped', ...over }) as unknown as ScreenPlan;

/** A page with a typed answer in it, a name, an email and a profile-looking attribute: none of it may reach the report. */
function pageWithPersonalData(): HTMLElement {
  const input = { value: 'Asha Rao asha@example.test', name: 'guestName' };
  return { querySelectorAll: () => [input], textContent: 'Asha Rao asha@example.test', dataset: { ssNeeds: 'targetPx=72' } } as unknown as HTMLElement;
}

const shown = (p: ScreenPlan, over: Record<string, unknown> = {}): ScreenShown =>
  ({ step: p.step, mode: 'large-simple', locale: 'hi-IN', root: pageWithPersonalData(), plan: p, source: { lines: () => [] }, ...over }) as unknown as ScreenShown;

/** Waits until the screen just handed over is reported (its hash is a WebCrypto call, so a fixed wait would be a guess on a busy machine). */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 400 && !whyReport().shown; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
  whyExtension.onBoot?.({} as never)?.(); // a stopped shell: nothing on show
});

describe('whyReport', () => {
  it('before any screen is shown it is a defined report, not an error', () => {
    expect(whyReport()).toEqual({ shown: false });
  });

  it('after a screen it names the preset, class, source, hash and the number of hidden details', async () => {
    const p = plan('choose_room');
    whyExtension.onScreen?.(shown(p));
    await settle();
    const report = whyReport();
    expect(report).toEqual({
      shown: true,
      preset: 'large-simple',
      classId: 'C3',
      planSource: 'shipped',
      planHash: await planHash(p),
      audit: null,
      bindings: [],
      hiddenDetails: 2,
    });
  });

  it('carries no personal data, no ability value and no profile field, whatever the page held (no layout half passed)', async () => {
    whyExtension.onScreen?.(shown(plan('review')));
    await settle();
    const report = whyReport();
    expect(Object.keys(report).sort().every((key) => ALLOWED.includes(key))).toBe(true);
    const text = JSON.stringify(report);
    for (const secret of ['Asha', 'asha@example.test', 'guestName', 'targetPx', 'chunkLimit', 'fitts', 'needs', 'hi-IN', 'ability', 'profile']) {
      expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
    }
  });

  it('the plan hash is the plan\'s own: the same layout in any language reports the same hash', async () => {
    const p = plan('choose_room');
    whyExtension.onScreen?.(shown(p, { locale: 'en-IN' }));
    await settle();
    const first = whyReport();
    whyExtension.onScreen?.(shown(p, { locale: 'hi-IN' }));
    await settle();
    expect(whyReport()).toEqual(first);
  });

  it('reports a live-built plan as live and a cached one as cache', async () => {
    for (const source of ['live', 'cache'] as const) {
      whyExtension.onScreen?.(shown(plan('hold', { source })));
      await settle();
      expect(whyReport()).toMatchObject({ shown: true, planSource: source });
    }
  });

  it('only the newest screen is reported: a hash that finishes for an older screen is dropped', async () => {
    const older = plan('search');
    const newer = plan('choose_room');
    whyExtension.onScreen?.(shown(older));
    whyExtension.onScreen?.(shown(newer));
    await settle();
    expect(whyReport()).toMatchObject({ shown: true, planHash: await planHash(newer) });
  });

  it('a stopped shell has no screen on show', async () => {
    whyExtension.onScreen?.(shown(plan('search')));
    await settle();
    expect(whyReport().shown).toBe(true);
    const stop = whyExtension.onBoot?.({} as never);
    if (typeof stop === 'function') stop();
    expect(whyReport()).toEqual({ shown: false });
  });

  it('picks up the audit gate\'s evidence when the shell passes it, and ignores evidence that is malformed', async () => {
    whyExtension.onScreen?.(shown(plan('search'), { gate: { via: 'signature', catalogHash: CATALOG, ts: '2027-01-04T10:12:00Z' } }));
    await settle();
    expect(whyReport()).toMatchObject({ catalogHash: CATALOG, audit: { result: 'pass', verified: true, ts: '2027-01-04T10:12:00Z' } });
    whyExtension.onScreen?.(shown(plan('search'), { gate: { via: 'live', catalogHash: CATALOG } }));
    await settle();
    expect(whyReport()).toMatchObject({ audit: { result: 'pass', verified: false } });
    for (const gate of [{ via: 'maybe', catalogHash: CATALOG }, { via: 'live', catalogHash: 'not-a-hash' }, 'signature', null]) {
      whyExtension.onScreen?.(shown(plan('search'), { gate }));
      await settle();
      const report = whyReport();
      expect(report).toMatchObject({ shown: true, audit: null });
      expect('catalogHash' in report).toBe(false);
    }
  });
  const LAYOUT = {
    v: 1, step: 'choose_room', preset: 'large-simple', classId: 'C3',
    structural: { chunking: 'few', choice: 'cards', nav: 'wizard', modality: 'tap', scan: 'linear' },
    chunkLimit: 3, pages: 2, target: { px: 72, floorPx: 64, floorFrom: 'raised', gapPx: 16, pointer: 'slower' }, estimateS: 14,
    rejected: [{ kind: 'target', px: 64, reason: 'floor' }],
  };

  it('with the layout half it reports the size and chunk limit the layout used (technical-doc 6.1), and nothing measured', async () => {
    whyExtension.onScreen?.(shown(plan('choose_room'), { layout: LAYOUT }));
    await settle();
    const report = whyReport();
    expect(report).toMatchObject({ shown: true, ability: { targetPx: 72, chunkLimit: 3 }, layout: LAYOUT });
    expect(Object.keys(report).sort().every((key) => ALLOWED.includes(key))).toBe(true);
    const text = JSON.stringify(report).toLowerCase();
    for (const forbidden of ['asha', 'guestname', 'fitts', 'errorrate', 'intercept', 'needs', 'profile', 'hi-in']) expect(text).not.toContain(forbidden);
  });

  it('a layout half of the wrong shape is ignored, so no ability is invented', async () => {
    for (const layout of [{ ...LAYOUT, v: 2 }, { ...LAYOUT, target: { px: 'big' } }, { ...LAYOUT, rejected: 'none' }, 'layout', null]) {
      whyExtension.onScreen?.(shown(plan('choose_room'), { layout }));
      await settle();
      const report = whyReport();
      expect(report).toMatchObject({ shown: true });
      expect('layout' in report).toBe(false);
      expect('ability' in report).toBe(false);
    }
  });

  it('lists each button with its words and the action it drives; a bound data value is never read', async () => {
    const asked: string[] = [];
    const source = { lines: (ref: string) => (asked.push(ref), ref.startsWith('action.') ? [`words of ${ref}`] : []) };
    const p = plan('choose_room', {
      nodes: [
        { c: 'ss-button', label: 'action.hold_room.label', bind: { action: '$flow.hold_room' } },
        { c: 'ss-choice-cards', legend: 'action.choose.legend', text: '$data.rooms.title', bind: { action: '$flow.choose' } },
        { c: 'ss-text-block', text: '$data.guest.name' },
        { c: 'ss-button', label: 'action.continue.label' },
        { c: 'ss-button', text: '$data.guest.email', bind: { action: '$flow.continue' } },
      ],
    });
    whyExtension.onScreen?.(shown(p, { source }));
    await settle();
    const report = whyReport();
    expect(report).toMatchObject({
      bindings: [
        { label: 'words of action.hold_room.label', action: '$flow.hold_room' },
        { label: 'words of action.choose.legend', action: '$flow.choose' },
      ],
    });
    expect(asked.every((ref) => !ref.startsWith('$'))).toBe(true);
  });
});
