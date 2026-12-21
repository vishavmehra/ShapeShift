// The visitor's presentation tokens, copied from the live render root onto an audit frame's root.
// The mode picks the target-size floor and the text scale, and the theme picks the colours, so the
// audit must see the same tokens the visitor will (I5). Copying from the root the shell already
// set (`applyTokens`) keeps one source of truth: whatever the shell writes there, the audit sees.
// Only `data-ss-*` attributes and `--ss-*` custom properties move; nothing else on the root does.
// Pure DOM attribute and CSSOM writes (no markup, R4).

const ATTR_PREFIX = 'data-ss-';
const PROP_PREFIX = '--ss-';

export function copyTokens(from: HTMLElement, to: HTMLElement): void {
  for (const attr of Array.from(from.attributes)) {
    if (attr.name.startsWith(ATTR_PREFIX)) to.setAttribute(attr.name, attr.value);
  }
  for (let i = 0; i < from.style.length; i += 1) {
    const name = from.style.item(i);
    if (name.startsWith(PROP_PREFIX)) to.style.setProperty(name, from.style.getPropertyValue(name));
  }
}
