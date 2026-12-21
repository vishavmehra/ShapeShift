// Direct calls in flight (D-79). A tap's `runDirect` marks itself here from start to end, so the
// confirm port can tell a confirm that belongs to a tap from one that a stale model turn raised.
export interface Activity {
  /** Marks one call in flight; the returned function ends it (ending twice counts once). */
  enter(): () => void;
  active(): boolean;
}

export function createActivity(): Activity {
  let open = 0;
  return {
    enter() {
      open += 1;
      let left = false;
      return () => {
        if (!left) open -= 1;
        left = true;
      };
    },
    active: () => open > 0,
  };
}
