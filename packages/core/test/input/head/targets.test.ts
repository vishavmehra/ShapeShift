// Reading the page: which controls the pointer may land on. The dialog's accept is never one (D-48).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createTargetIndex, TARGET_SELECTOR, type HeadDoc, type HeadEl, type HeadRoot } from '../../../src/input/head/targets';
import { box, FakeEl, fakePage, VP } from './fixtures';

const index = (page: ReturnType<typeof fakePage>, block?: string) =>
  createTargetIndex({ root: page.root, doc: page.doc, viewport: () => VP, ...(block === undefined ? {} : { block }) });

// What the real DOM types must satisfy, checked by tsc (the shell passes the real root and document).
// tsc is lenient about the generic querySelectorAll, so the element is checked on its own as well.
export const realTypesFit = (el: HTMLElement, d: Document): [HeadRoot, HeadDoc, HeadEl] => [el, d, el];

describe('createTargetIndex', () => {
  it('a plain control is enabled and visible, with its rectangle', () => {
    const page = fakePage([new FakeEl(box(100, 100, 200, 60))]);
    expect(index(page).collect()).toEqual([{ id: expect.any(String), rect: { x: 100, y: 100, w: 200, h: 60 }, enabled: true, visible: true }]);
  });

  it.each(['[disabled]', '[aria-disabled="true"]', '[inert]', '[data-ss-no-dwell]', '[data-ss-real-gesture]', 'a[target="_blank"]'])('a control with %s (itself or an ancestor) is not enabled', (trait) => {
    const t = index(fakePage([new FakeEl(box(0, 0, 100, 50), [trait])])).collect()[0];
    expect(t).toMatchObject({ enabled: false, visible: true });
  });

  it('the shell can keep more controls out (for example one that starts a write)', () => {
    const page = fakePage([new FakeEl(box(0, 0, 100, 50), ['[data-ss-write]'])]);
    expect(index(page).collect()[0]?.enabled).toBe(true);
    expect(index(page, '[data-ss-write]').collect()[0]?.enabled).toBe(false);
  });

  it('is not visible when hidden, empty, outside the viewport, or covered by something that is not it', () => {
    const cover = new FakeEl(box(0, 0, 1000, 800), [], 'backdrop');
    const cases: Array<[string, FakeEl[], FakeEl[]]> = [
      ['hidden', [new FakeEl(box(0, 0, 100, 50), ['[hidden]'])], []],
      ['no width', [new FakeEl(box(0, 0, 0, 50))], []],
      ['off the left', [new FakeEl(box(-300, 0, 100, 50))], []],
      ['below the fold', [new FakeEl(box(0, 900, 100, 50))], []],
      ['under a modal backdrop', [new FakeEl(box(0, 0, 100, 50))], [cover]],
    ];
    for (const [label, controls, overlays] of cases) {
      expect(index(fakePage(controls, overlays)).collect()[0]?.visible, label).toBe(false);
    }
  });

  it('a control half off screen is hit-tested where it is on screen', () => {
    const t = index(fakePage([new FakeEl(box(-50, 100, 200, 60))])).collect()[0];
    expect(t?.visible).toBe(true);
  });

  it('an element keeps its id across reads, a new one gets a new id, and an id is never reused', () => {
    const a = new FakeEl(box(0, 0, 100, 50));
    const b = new FakeEl(box(0, 100, 100, 50));
    const page = fakePage([a, b]);
    const ix = index(page);
    const first = ix.collect();
    page.controls.splice(0, 1); // a leaves
    const second = ix.collect();
    page.controls.unshift(new FakeEl(box(0, 200, 100, 50)));
    const third = ix.collect();
    expect(second[0]?.id).toBe(first[1]?.id);
    expect(third[1]?.id).toBe(first[1]?.id);
    expect(new Set([...first, ...second, ...third].map((t) => t.id)).size).toBe(3);
  });

  it('press clicks the element read last, and says false for one that is gone', () => {
    const a = new FakeEl(box(0, 0, 100, 50));
    const page = fakePage([a]);
    const ix = index(page);
    const id = ix.collect()[0]?.id ?? '';
    expect(ix.press(id)).toBe(true);
    expect(a.clicks).toBe(1);
    page.controls.length = 0;
    ix.collect();
    expect(ix.press(id)).toBe(false);
    expect(ix.press('nope')).toBe(false);
  });

  it('the targets are the native controls, so a catalog button is its inner <button>', () => {
    expect(TARGET_SELECTOR.split(',').map((s) => s.trim())).toEqual(['button', 'input[type="radio"]', 'input[type="checkbox"]', 'a[href]']);
  });

  it('PR-H5: whatever else is true, anything under [data-ss-no-dwell] is never enabled', () => {
    const traits = fc.subarray(['[disabled]', '[aria-disabled="true"]', '[inert]', '[hidden]', '[data-ss-no-dwell]', '[data-ss-real-gesture]', 'a[target="_blank"]', '[data-ss-write]'], { minLength: 0 });
    fc.assert(
      fc.property(fc.array(traits, { minLength: 1, maxLength: 8 }), fc.boolean(), (list, withBlock) => {
        const page = fakePage(list.map((tr, i) => new FakeEl(box(0, i * 60, 100, 50), tr)));
        const out = index(page, withBlock ? '[data-ss-write]' : undefined).collect();
        return out.every((t, i) => {
          const tr = list[i] ?? [];
          const barred = tr.includes('[data-ss-no-dwell]') || tr.includes('[disabled]') || tr.includes('[aria-disabled="true"]') || tr.includes('[inert]') || tr.includes('[data-ss-real-gesture]') || tr.includes('a[target="_blank"]') || (withBlock && tr.includes('[data-ss-write]'));
          return t.enabled === !barred;
        });
      }),
    );
  });
});
