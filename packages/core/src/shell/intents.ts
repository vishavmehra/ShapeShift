// BROWSER ONLY. What the visitor does in a shown screen, as a Tap (surface.ts). The renderer puts
// `data-ss-action` on buttons and choice lists and `data-ss-field` on every input (compile/render/
// nodes.ts), so a tap is read from those attributes and the inputs' own `value`, never from text.
// Values are typed text, option ids and numbers as text; they go straight to the shell, which saves
// a personal one in the vault and keeps only a pointer (R6). Nothing is stored or logged here.
import type { Tap } from './surface';

/** The inputs that hold what the visitor typed or picked in place. Choice lists report through `ss-choose`. */
const INPUTS = new Set(['SS-TEXT', 'SS-STEPPER', 'SS-DATE']);

const flowAction = (name: string): string => `$flow.${name}`;

/** Field name to current value, for every input in the screen. An emptied input reports '' so the shell can say it needs an answer (D-129). */
export function valuesIn(root: ParentNode): Record<string, string> {
  const out: Record<string, string> = {};
  for (const el of root.querySelectorAll('[data-ss-field]')) {
    const field = el.getAttribute('data-ss-field');
    const value = (el as { value?: unknown }).value;
    if (field !== null && INPUTS.has(el.tagName) && typeof value === 'string') out[field] = value;
  }
  return out;
}

/** Turns clicks and the catalog's events inside `root` into taps. The listeners go with the root. */
export function listenForTaps(root: HTMLElement, onTap: (tap: Tap) => void): void {
  root.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest('ss-button[data-ss-action]');
    const name = button?.getAttribute('data-ss-action');
    if (name === null || name === undefined) return;
    // Going back saves nothing the visitor did not choose to keep.
    onTap(name === 'back' ? { action: flowAction(name) } : { action: flowAction(name), values: valuesIn(root) });
  });
  root.addEventListener('ss-choose', (event) => {
    const host = (event.target as Element | null)?.closest('[data-ss-field]');
    const field = host?.getAttribute('data-ss-field');
    const value = (event as CustomEvent<{ value?: unknown }>).detail?.value;
    if (host == null || field == null || (typeof value !== 'string' && typeof value !== 'number')) return;
    onTap({ action: flowAction(host.getAttribute('data-ss-action') ?? 'choose'), values: { [field]: value } });
  });
  root.addEventListener('ss-review-change', (event) => {
    const group = (event as CustomEvent<{ group?: unknown }>).detail?.group;
    if (typeof group === 'string') onTap({ action: flowAction('change'), arg: group });
  });
}
