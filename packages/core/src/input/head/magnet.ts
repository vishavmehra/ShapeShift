// The target magnet (technical-doc §5.8): the pointer snaps to the nearest target within a radius,
// and stays on it until it is clearly somewhere else (hysteresis), so jitter at a boundary does not flip
// the choice. Distance is to the target's rectangle (0 inside it), so a wide card is caught anywhere on it,
// not only near its centre; it is a superset of "centre within the radius". Pure.
//   - a target that is not `enabled` or not `visible`, or has no area, is never a candidate (PR-H2);
//   - the held target is kept while the pointer is within radius + hysteresis of it;
//   - a rival replaces it only if it is within the radius and nearer by more than the hysteresis.
import { MAGNET_HYSTERESIS_PX, MAGNET_RADIUS_PX } from './config';
import type { HeadTarget, Point } from './types';

export interface MagnetParams {
  readonly radius: number;
  readonly hysteresis: number;
}

export const DEFAULT_MAGNET: MagnetParams = { radius: MAGNET_RADIUS_PX, hysteresis: MAGNET_HYSTERESIS_PX };

export interface Snap {
  /** The captured target, or null. */
  readonly id: string | null;
  /** Where the pointer is drawn: the target's centre when captured, else where it really is. */
  readonly point: Point;
}

/** Can the pointer ever land on this target? */
export const isUsable = (t: HeadTarget): boolean =>
  t.enabled &&
  t.visible &&
  [t.rect.x, t.rect.y, t.rect.w, t.rect.h].every(Number.isFinite) &&
  t.rect.w > 0 &&
  t.rect.h > 0;

const centreOf = (t: HeadTarget): Point => ({ x: t.rect.x + t.rect.w / 2, y: t.rect.y + t.rect.h / 2 });

/** Distance from a point to a target's rectangle; 0 when the point is inside it. */
export function rectDistance(p: Point, t: HeadTarget): number {
  const dx = Math.max(t.rect.x - p.x, 0, p.x - (t.rect.x + t.rect.w));
  const dy = Math.max(t.rect.y - p.y, 0, p.y - (t.rect.y + t.rect.h));
  return Math.hypot(dx, dy);
}

/** Is the pointer still on this target, as far as the magnet is concerned? Used again at the moment of a press. */
export const stillCaptured = (p: Point, t: HeadTarget, m: MagnetParams = DEFAULT_MAGNET): boolean =>
  isUsable(t) && rectDistance(p, t) <= m.radius + m.hysteresis;

interface Scored {
  readonly t: HeadTarget;
  readonly d: number;
  readonly c: number;
}

// Nearest rectangle first, then nearest centre, then id, so the answer never depends on list order.
const better = (a: Scored, b: Scored): boolean =>
  a.d !== b.d ? a.d < b.d : a.c !== b.c ? a.c < b.c : a.t.id < b.t.id;

export function snapToTarget(
  pointer: Point,
  targets: readonly HeadTarget[],
  current: string | null,
  m: MagnetParams = DEFAULT_MAGNET,
): Snap {
  if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) return { id: null, point: pointer };
  let best: Scored | undefined;
  let held: Scored | undefined;
  for (const t of targets) {
    if (!isUsable(t)) continue;
    const c = centreOf(t);
    const s: Scored = { t, d: rectDistance(pointer, t), c: Math.hypot(pointer.x - c.x, pointer.y - c.y) };
    if (t.id === current) held = s;
    if (s.d <= m.radius && (best === undefined || better(s, best))) best = s;
  }
  let pick: Scored | undefined = best;
  if (held !== undefined && held.d <= m.radius + m.hysteresis) {
    pick = best !== undefined && best.t.id !== held.t.id && best.d + m.hysteresis < held.d ? best : held;
  }
  return pick === undefined ? { id: null, point: pointer } : { id: pick.t.id, point: centreOf(pick.t) };
}
