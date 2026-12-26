// The skeleton (performance.md 4.2): up only for a slow screen, hidden from assistive tech, never focused, gives the page back only when
// nothing else did, and keeps the height of what it replaces.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SKELETON_AFTER_MS } from '../../src/config/thresholds';
import { createSkeleton, skeletonHeading } from '../../src/shell/skeleton';
import type { ScreenPlan } from '../../src/types';

class Fake {
  hidden = false;
  textContent = '';
  parent: Fake | null = null;
  readonly attrs = new Map<string, string>();
  readonly styles = new Map<string, string>();
  readonly kids: Fake[] = [];
  readonly style = { setProperty: (k: string, v: string): void => void this.styles.set(k, v) };
  constructor(readonly height = 0) {}
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  append(...n: Fake[]): void {
    this.kids.push(...n);
  }
  before(n: Fake): void {
    siblings.push(n);
    n.parent = this;
  }
  remove(): void {
    const i = siblings.indexOf(this);
    if (i >= 0) siblings.splice(i, 1);
  }
  getBoundingClientRect(): { height: number } {
    return { height: this.height };
  }
  focus = vi.fn();
}
let siblings: Fake[] = [];

function setup(): { sk: ReturnType<typeof createSkeleton>; root: Fake; original: Fake } {
  const root = new Fake(480);
  const original = new Fake(900);
  root.hidden = true; // the page as it loads: the original is on show
  const doc = { createElement: (): HTMLElement => new Fake() as unknown as HTMLElement };
  return { sk: createSkeleton({ doc, root: root as unknown as HTMLElement, original: original as unknown as HTMLElement }), root, original };
}
const late = (): void => void vi.advanceTimersByTime(SKELETON_AFTER_MS);

describe('skeleton', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    siblings = [];
  });
  afterEach(() => vi.useRealTimers());

  it('a screen that is there in time never shows one', () => {
    const { sk, original } = setup();
    const end = sk.begin('Your stay');
    vi.advanceTimersByTime(SKELETON_AFTER_MS - 1);
    end(true, true);
    late();
    expect(siblings).toHaveLength(0);
    expect(original.hidden).toBe(false);
  });

  it('a slow screen gets the heading, aria-hidden, the height of what it replaces, no focus, and the covered page is hidden', () => {
    const { sk, original } = setup();
    sk.begin('Your stay');
    late();
    const [box] = siblings;
    expect(box?.attrs.get('aria-hidden')).toBe('true');
    expect(box?.attrs.has('role')).toBe(false);
    expect(box?.attrs.has('aria-live')).toBe(false);
    expect(box?.styles.get('min-block-size')).toBe('900px');
    expect(box?.kids[0]?.textContent).toBe('Your stay');
    expect(original.hidden).toBe(true);
    expect(box?.focus).not.toHaveBeenCalled();
    expect(original.focus).not.toHaveBeenCalled();
  });

  it('a committed screen removes it and gives nothing back (the committer did the swap)', () => {
    const { sk, original } = setup();
    const end = sk.begin('Your stay');
    late();
    end(true, true);
    expect(siblings).toHaveLength(0);
    expect(original.hidden).toBe(true);
  });

  it('a refused screen that is still the current one puts the page back; a replaced one does not', () => {
    const a = setup();
    const endA = a.sk.begin('Your stay');
    late();
    endA(false, true);
    expect(siblings).toHaveLength(0);
    expect(a.original.hidden).toBe(false);

    const b = setup();
    const endB = b.sk.begin('Your stay');
    late();
    endB(false, false);
    expect(siblings).toHaveLength(0);
    expect(b.original.hidden).toBe(true);
  });

  it('two screens in flight: the first ending does not take it down; cancel drops it with nothing given back', () => {
    const { sk, original } = setup();
    const first = sk.begin('One');
    sk.begin('Two');
    late();
    first(false, false);
    expect(siblings).toHaveLength(1);
    sk.cancel();
    expect(siblings).toHaveLength(0);
    expect(original.hidden).toBe(true);
  });

  it('the heading is the plan own h1 from copy; none, or a key the table lacks, is an empty heading', () => {
    const plan = { nodes: [{ c: 'ss-heading', level: 2, text: 'a.b' }, { c: 'ss-heading', level: 1, text: 'step.title' }] } as unknown as ScreenPlan;
    expect(skeletonHeading(plan, (k) => (k === 'step.title' ? 'Your stay' : undefined))).toBe('Your stay');
    expect(skeletonHeading(plan, () => undefined)).toBe('');
    expect(skeletonHeading({ nodes: [] } as unknown as ScreenPlan, () => 'x')).toBe('');
  });
});
