// Plain shapes shared by the head-pointer modules. Types only. Positions are CSS pixels in the
// viewport (origin top-left), except a `Pose`, which is in face widths (map.ts).

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Viewport {
  readonly w: number;
  readonly h: number;
}

/**
 * Something the pointer can land on. `enabled` is false for a disabled control and for anything under
 * `[data-ss-no-dwell]` (the dialog's accept, D-48); `visible` is false when it is hidden, off screen or
 * covered. The magnet ignores both kinds, so it can never choose them (PR-H2).
 */
export interface HeadTarget {
  readonly id: string;
  readonly rect: Rect;
  readonly enabled: boolean;
  readonly visible: boolean;
}

/** One landmark of the face mesh, normalised to the camera image (0 to 1). */
export interface Landmark {
  readonly x: number;
  readonly y: number;
}

/** The state of the head pointer as the shell shows it (copy.ts maps each to a copy key). */
export type HeadStatus =
  | 'off'
  | 'loading'
  | 'calibrating'
  | 'tracking'
  | 'lost'
  | 'paused'
  | 'denied'
  | 'unavailable';
