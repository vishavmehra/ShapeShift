// The arming window of the commit dialog (NEW-16): a press on its buttons in the first `windowMs` after it opened is ignored,
// not queued. A tremor or a double tap on "Book this room" must not act on a dialog the visitor has not seen; the common OS
// double-click interval is 500 ms (DIALOG_ARM_MS). Pure: the clock is passed in. Not armed until `start()`: a dialog that
// never opened never accepts.
export interface Arm {
  /** The dialog has just opened: the window starts now. */
  start(): void;
  /** True once the window has passed. */
  readonly ready: boolean;
}

export function createArm(now: () => number, windowMs: number): Arm {
  let readyAt = Number.POSITIVE_INFINITY;
  return {
    start: () => void (readyAt = now() + windowMs),
    get ready() {
      return now() >= readyAt;
    },
  };
}
