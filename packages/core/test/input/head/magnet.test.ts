// The target magnet. PR-H2: it never picks a disabled or hidden target, whatever the pointer does.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MAGNET, isUsable, rectDistance, snapToTarget, stillCaptured, type MagnetParams } from '../../../src/input/head/magnet';
import type { HeadTarget, Point } from '../../../src/input/head/types';
import { tgt } from './fixtures';

const M: MagnetParams = DEFAULT_MAGNET; // radius 48, hysteresis 12
const A = tgt('a', 100, 100); // 100..200 x 100..150
const B = tgt('b', 260, 100); // a 60 px gap from A

describe('magnet: unit', () => {
  it('uses the documented radius (config §2) and a hysteresis smaller than half of it', () => {
    expect(M.radius).toBe(48);
    expect(M.hysteresis).toBeLessThan(M.radius / 2);
  });

  it('inside a target is distance 0; a wide card is caught anywhere on it, not only near its centre', () => {
    const card = tgt('card', 0, 0, 600, 80);
    expect(rectDistance({ x: 590, y: 70 }, card)).toBe(0);
    expect(snapToTarget({ x: 590, y: 70 }, [card], null, M).id).toBe('card');
  });

  it('snaps to the centre of the nearest target within the radius, else stays where it is', () => {
    expect(snapToTarget({ x: 210, y: 125 }, [A, B], null, M)).toEqual({ id: 'a', point: { x: 150, y: 125 } });
    expect(snapToTarget({ x: 230, y: 400 }, [A, B], null, M)).toEqual({ id: null, point: { x: 230, y: 400 } });
    expect(snapToTarget({ x: 230, y: 125 }, [A, B], null, M).id).toBe('a'); // 30 px from each rectangle and from each centre: the tie goes to the lower id
  });

  it('ignores disabled, hidden and area-less targets', () => {
    const off = tgt('off', 100, 100, 100, 50, { enabled: false });
    const hid = tgt('hid', 100, 100, 100, 50, { visible: false });
    const flat = tgt('flat', 100, 100, 0, 50);
    for (const t of [off, hid, flat]) expect(isUsable(t)).toBe(false);
    expect(snapToTarget({ x: 150, y: 125 }, [off, hid, flat], null, M).id).toBeNull();
    expect(snapToTarget({ x: 150, y: 125 }, [off, hid, A], null, M).id).toBe('a');
  });

  it('holds the target until the pointer is beyond radius + hysteresis', () => {
    const at = (dx: number): Point => ({ x: 200 + dx, y: 125 });
    expect(snapToTarget(at(M.radius + M.hysteresis - 1), [A], 'a', M).id).toBe('a');
    expect(snapToTarget(at(M.radius + M.hysteresis + 1), [A], 'a', M).id).toBeNull();
    expect(snapToTarget(at(M.radius + M.hysteresis - 1), [A], null, M).id).toBeNull(); // not held: radius only
  });

  it('a rival takes over only when it is within the radius and nearer by more than the hysteresis', () => {
    const near = tgt('near', 225, 100); // 25 px right of A
    // pointer 5 px from A, 20 px from near: A holds
    expect(snapToTarget({ x: 205, y: 125 }, [A, near], 'a', M).id).toBe('a');
    // pointer inside near (distance 0), 30 px from A: 0 + 12 < 30, so near takes over
    expect(snapToTarget({ x: 240, y: 125 }, [A, near], 'a', M).id).toBe('near');
  });

  it('a held target that went away is not kept', () => {
    expect(snapToTarget({ x: 150, y: 125 }, [B], 'a', M).id).toBeNull();
    expect(snapToTarget({ x: 150, y: 125 }, [tgt('a', 100, 100, 100, 50, { enabled: false })], 'a', M).id).toBeNull();
  });

  it('a pointer that is not a number captures nothing', () => {
    expect(snapToTarget({ x: Number.NaN, y: 1 }, [A], 'a', M).id).toBeNull();
  });

  it('stillCaptured: usable and within radius + hysteresis', () => {
    expect(stillCaptured({ x: 150, y: 125 }, A, M)).toBe(true);
    expect(stillCaptured({ x: 150, y: 125 }, { ...A, enabled: false }, M)).toBe(false);
    expect(stillCaptured({ x: 600, y: 125 }, A, M)).toBe(false);
  });
});

const targetArb = fc.record({
  id: fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'),
  x: fc.integer({ min: 0, max: 900 }),
  y: fc.integer({ min: 0, max: 700 }),
  w: fc.integer({ min: 0, max: 300 }),
  h: fc.integer({ min: 0, max: 120 }),
  enabled: fc.boolean(),
  visible: fc.boolean(),
});
const listArb = fc.uniqueArray(targetArb, { selector: (t) => t.id, maxLength: 6 }).map((rs): HeadTarget[] =>
  rs.map((r) => ({ id: r.id, rect: { x: r.x, y: r.y, w: r.w, h: r.h }, enabled: r.enabled, visible: r.visible })),
);
const pointArb = fc.record({ x: fc.integer({ min: -100, max: 1100 }), y: fc.integer({ min: -100, max: 900 }) });
const heldArb = fc.constantFrom<string | null>(null, 'a', 'b', 'c', 'd', 'e', 'f');

/** Does the pick obey PR-H2? A null pick always does. */
function picksUsable(pick: string | null, list: readonly HeadTarget[]): boolean {
  if (pick === null) return true;
  const t = list.find((x) => x.id === pick);
  return t !== undefined && t.enabled && t.visible;
}

describe('magnet: properties', () => {
  it('PR-H2 positive: never a disabled, hidden or area-less target; a pick is within reach and at its centre', () => {
    fc.assert(
      fc.property(listArb, pointArb, heldArb, (list, p, held) => {
        const s = snapToTarget(p, list, held, M);
        if (!picksUsable(s.id, list)) return false;
        if (s.id === null) return s.point.x === p.x && s.point.y === p.y;
        const t = list.find((x) => x.id === s.id) as HeadTarget;
        return isUsable(t) && rectDistance(p, t) <= M.radius + M.hysteresis && s.point.x === t.rect.x + t.rect.w / 2;
      }),
      { numRuns: 500 },
    );
  });

  it('PR-H2 negative: a magnet that ignores the flags fails the same check', () => {
    const careless = (p: Point, list: readonly HeadTarget[]): string | null => {
      let best: HeadTarget | undefined;
      for (const t of list) if (rectDistance(p, t) <= M.radius && (best === undefined || rectDistance(p, t) < rectDistance(p, best))) best = t;
      return best?.id ?? null;
    };
    expect(() => fc.assert(fc.property(listArb, pointArb, (list, p) => picksUsable(careless(p, list), list)), { numRuns: 500 })).toThrow();
  });

  it('with nothing held, the answer does not depend on the order of the list', () => {
    fc.assert(
      fc.property(listArb, pointArb, (list, p) => snapToTarget(p, list, null, M).id === snapToTarget(p, [...list].reverse(), null, M).id),
      { numRuns: 300 },
    );
  });

  it('a held usable target within radius + hysteresis is never dropped for nothing', () => {
    fc.assert(
      fc.property(listArb, pointArb, heldArb, (list, p, held) => {
        const h = list.find((t) => t.id === held);
        if (h === undefined || !isUsable(h) || rectDistance(p, h) > M.radius + M.hysteresis) return true;
        return snapToTarget(p, list, held, M).id !== null;
      }),
      { numRuns: 300 },
    );
  });
});
