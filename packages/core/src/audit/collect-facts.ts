// BROWSER ONLY. Reads the facts `analytic.ts` judges from a rendered sandbox document.
// Geometry comes from getBoundingClientRect, so this needs a real layout engine; the rules that
// judge the facts are unit tested without one.
import type { AnalyticFacts, ControlFact } from './analytic';

const CONTROLS = 'button, a[href], input:not([type="hidden"]), select, textarea, summary';
const LIVE = '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]';

/** Fast approximation of the accessible name. axe is the authority; this only needs to be safe. */
function nameOf(el: HTMLElement, doc: Document): string {
  const label = el.getAttribute('aria-label');
  if (label !== null && label.trim() !== '') return label;
  const by = el.getAttribute('aria-labelledby');
  if (by !== null) {
    const text = by.split(/\s+/).map((id) => doc.getElementById(id)?.textContent ?? '').join(' ');
    if (text.trim() !== '') return text;
  }
  // The element belongs to the audit frame, another realm: it is not an instance of this window's
  // HTMLInputElement and the like, so the kind is read from the tag name, never `instanceof`.
  const tag = el.localName;
  if (tag === 'input' || tag === 'select' || tag === 'textarea') {
    const field = el as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const viaLabel = Array.from(field.labels ?? [], (l) => l.textContent ?? '').join(' ');
    if (viaLabel.trim() !== '') return viaLabel;
    if (tag === 'input' && ['button', 'submit', 'reset'].includes((field as HTMLInputElement).type)) return field.value;
    return field.getAttribute('title') ?? ''; // a field is never named by its own content (a select's options)
  }
  return el.textContent ?? el.getAttribute('title') ?? '';
}

export function collectFacts(doc: Document): AnalyticFacts {
  const controls: ControlFact[] = [];
  for (const el of doc.querySelectorAll<HTMLElement>(CONTROLS)) {
    if (el.matches(':disabled') || el.getClientRects().length === 0) continue; // inert or not rendered
    const box = el.getBoundingClientRect();
    controls.push({ name: nameOf(el, doc), width: box.width, height: box.height });
  }
  const headings = Array.from(doc.querySelectorAll('h1, h2, h3, h4, h5, h6'), (h) => Number(h.tagName.slice(1)));
  const positiveTabIndex = Array.from(doc.querySelectorAll<HTMLElement>('[tabindex]')).filter((e) => e.tabIndex > 0).length;
  return { controls, headings, liveRegions: doc.querySelectorAll(LIVE).length, positiveTabIndex };
}
