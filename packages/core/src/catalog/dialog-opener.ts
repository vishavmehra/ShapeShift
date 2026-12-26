// Where focus goes when a dialog closes (flow.md §14): the control that was focused when it opened. A pointer press does not
// always focus a button: Safari and WebKit on a mouse click or a tap, and every browser on a script click (the head pointer's
// dwell, a voice "yes"), leave <body> (or the screen's heading, which took focus when the screen came in) focused. Then the
// answer is the last control pressed, if it is still on the page. A key press forgets it: a dialog a key opens is not a pointer's.
// VERIFY IN BROWSER (WebKit/Safari): a click on a <button> leaves document.activeElement as <body>; covered by ss-dialog-focus.pw.ts.
const CONTROL = 'button, a[href], input, select, textarea, summary';
let pressed: HTMLElement | null = null;
let tracking = false;

/** Starts remembering the last control pressed. Call once, before any dialog can open (the catalog's define step does). */
export function trackPresses(): void {
  if (tracking || typeof document === 'undefined') return;
  tracking = true;
  document.addEventListener('keydown', () => void (pressed = null), true); // Enter and Space then click: the click sets it again
  document.addEventListener(
    'click',
    (event) => {
      const control = event.target instanceof Element ? event.target.closest<HTMLElement>(CONTROL) : null;
      if (control !== null && control.closest('ss-dialog-presenter') === null) pressed = control; // not our own buttons
    },
    true,
  );
}

/** The element to refocus when a dialog opened now closes. */
export function returnTarget(): HTMLElement | null {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (active?.matches(CONTROL) === true) return active; // a control that has focus is where the visitor is
  return pressed?.isConnected === true ? pressed : active;
}
