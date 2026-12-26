// A stepper press reaches assistive technology through the engine's one status line (B-054, D-64).
// ss-stepper adds no live region of its own: its buttons call stepUp()/stepDown() and fire a bubbling `change`.
// This listener turns each `change` into one short status line, "Nights: 3", through the copy key
// field.stepper.value. One `change` is one line, so one press is one announcement, and a press at a limit
// (no change) says nothing. Only the stepper's own label and its whole-number value are said.
//
// VERIFY IN SCREEN READER: how long to wait before the line is spoken after a press (the two-frame delay of D-53)
// and whether NVDA, JAWS and VoiceOver speak it at all. Settled at the SR matrix (testing.md section 8.5); the
// delay lives in the status committer, not here.
const STEPPER = 'ss-stepper';
const WHOLE_NUMBER = /^-?\d+$/;

/** What a press says, or null when the stepper has no label or no whole number to say. `format` fills the copy key. */
export function stepperSaid(label: string, value: string, format: (label: string, value: string) => string): string | null {
  const name = label.trim();
  const number = value.trim();
  return name !== '' && WHOLE_NUMBER.test(number) ? format(name, number) : null;
}

/**
 * Says each stepper change under `root` through `say`. Returns the function that stops listening.
 * The label is the stepper's own `label` attribute, the value is its input's: nothing else is read.
 */
export function bindStepperStatus(root: Element, say: (text: string) => void, format: (label: string, value: string) => string): () => void {
  const onChange = (event: Event): void => {
    const target = event.target;
    const field = target instanceof Element ? target.closest(STEPPER) : null;
    if (field === null) return;
    const text = stepperSaid(field.getAttribute('label') ?? '', field.querySelector('input')?.value ?? '', format);
    if (text !== null) say(text);
  };
  root.addEventListener('change', onChange);
  return () => root.removeEventListener('change', onChange);
}
