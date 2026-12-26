// BROWSER ONLY. The one assertive region (`role="alert"`) for the hold warning (WCAG 2.2.1, D-109, D-145c).
// It sits just before the render root, so a new screen never wipes it, and it exists EMPTY before any text is
// written, because a live region made with its text already inside is not reliably announced. It never takes
// focus. R4: resolved copy goes in as text, never as markup. The look uses system colours, so it passes
// contrast in any theme without reading the mode's tokens (it is outside the root).
import type { SafeText } from '../types';

const LOOK: Readonly<Record<string, string>> = {
  border: '2px solid CanvasText',
  background: 'Canvas',
  color: 'CanvasText',
  padding: '0.75rem 1rem',
  margin: '0 0 1rem',
  'font-size': '1.125em',
};

export function createAlertRegion(doc: Document, before: HTMLElement): (text: SafeText | null) => void {
  const region = doc.createElement('div');
  region.setAttribute('role', 'alert');
  region.setAttribute('data-ss-alert', '');
  before.before(region);
  return (text) => {
    region.textContent = text ?? '';
    for (const [name, value] of Object.entries(LOOK)) {
      if (text === null || text === '') region.style.removeProperty(name);
      else region.style.setProperty(name, value);
    }
  };
}
