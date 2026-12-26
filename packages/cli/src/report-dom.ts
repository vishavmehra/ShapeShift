// The small DOM helpers of the owner report: escape, element, paragraph, section and table. Native elements only;
// every visible word is a copy key passed through `t`, every value from a file goes through `esc`.
import type { Translate } from './report-copy';

const ENTITIES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
export const el = (name: string, inner: string, attrs: Readonly<Record<string, string>> = {}): string =>
  `<${name}${Object.entries(attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}>${inner}</${name}>`;
export const p = (text: string): string => el('p', esc(text));

/** A table in a keyboard-focusable scroll region named by its caption (a wide table must not break reflow). */
export function table(t: Translate, id: string, captionKey: string, headKeys: readonly string[], rows: readonly (readonly string[])[]): string {
  const head = el('tr', headKeys.map((k) => el('th', esc(t(k)), { scope: 'col' })).join(''));
  const body = rows.map((r) => el('tr', r.map((c, i) => (i === 0 ? el('th', c, { scope: 'row' }) : el('td', c))).join(''))).join('');
  return el(
    'div',
    el('table', el('caption', esc(t(captionKey)), { id }) + el('thead', head) + el('tbody', body)),
    { class: 'scroll', role: 'region', 'aria-labelledby': id, tabindex: '0' },
  );
}

export const section = (t: Translate, titleKey: string, inner: string): string => el('section', el('h2', esc(t(titleKey))) + inner);
