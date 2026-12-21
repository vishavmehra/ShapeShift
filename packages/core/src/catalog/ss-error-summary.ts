/**
 * <ss-error-summary heading="..."> with the `items` property.
 *
 * Contract: docs/flow.md §14 ("Error on submit: error summary heading, summary lists fields with
 * links") and docs/accessibility.md §4 (focus the summary; it is NOT a live region, so the
 * two-live-region budget is untouched). Pattern after the GOV.UK error summary. Light DOM:
 *
 *   <ss-error-summary>
 *     <div class="ss-error-summary">          the frame: a 3x border and the alert icon
 *       <svg aria-hidden> <ss-heading level="2" focus-target>   (an h2, never a tab stop)
 *       <ul> <li><a href="#field">message</a></li> ...
 *
 *  - `heading` and each item's `text` are already-resolved copy (I4: the flow resolves copy
 *    keys; this element never invents a string). Use the same text as the field's own `error`.
 *  - `items` is an array of { text, field }. `field` is the id of the field element (an ss-text,
 *    ss-date, ...) or the id of its native control (the field's `controlId`). Assigning `items`
 *    is one "show": the heading takes focus (set before connecting, it takes focus on connect).
 *    An empty list removes the summary and takes no focus.
 *  - A link moves focus to its field with the field's own focus() and cancels the navigation,
 *    so a single-page screen never gains a #fragment. Without script it is still a link to
 *    #field. If the field is gone, nothing happens.
 *  - The caller decides there is an error; this element only lists what it is given.
 *  - Each link carries tabindex="0". It adds nothing in Chrome and Firefox, but Safari leaves links
 *    out of the Tab order unless the person has switched that on, and this list is the recovery
 *    path after a failed submit. An explicit tabindex puts them back.
 *
 * VERIFY IN SAFARI: tabindex="0" on the links makes them Tab stops (shown in Playwright WebKit; not
 * yet seen in Safari on macOS or iOS).
 * VERIFY IN SCREEN READER: focusing the h2 reads "There is a problem, heading level 2", then Tab
 * reads each message as a link (NVDA + Firefox/Chrome, VoiceOver + Safari).
 *
 * R4: nodes come from createElement/textContent only.
 */
import { createIcon } from './icons';

export interface ErrorSummaryItem {
  /** Already-resolved message, the same words as the field's own error. */
  readonly text: string;
  /** Id of the field element, or of its native control (`controlId`). */
  readonly field: string;
}

export class SsErrorSummary extends HTMLElement {
  static readonly observedAttributes = ['heading'];

  #items: readonly ErrorSummaryItem[] = [];
  #heading: HTMLElement | null = null;
  #focusOnConnect = false;

  get heading(): string {
    return this.getAttribute('heading') ?? '';
  }
  set heading(value: string) {
    this.setAttribute('heading', value);
  }

  get items(): readonly ErrorSummaryItem[] {
    return this.#items;
  }
  set items(next: readonly ErrorSummaryItem[]) {
    this.#items = next;
    this.#render();
    if (next.length === 0) this.#focusOnConnect = false;
    else if (this.isConnected) this.focus();
    else this.#focusOnConnect = true;
  }

  /** Focuses the summary heading. */
  override focus(options?: FocusOptions): void {
    this.#heading?.focus(options);
  }

  connectedCallback(): void {
    this.#render();
    if (this.#focusOnConnect) {
      this.#focusOnConnect = false;
      this.focus();
    }
  }

  attributeChangedCallback(): void {
    if (this.#heading !== null) this.#heading.setAttribute('text', this.heading);
  }

  #render(): void {
    if (this.#items.length === 0) {
      this.#heading = null;
      this.replaceChildren();
      return;
    }
    const heading = document.createElement('ss-heading');
    heading.setAttribute('level', '2');
    heading.setAttribute('focus-target', '');
    heading.setAttribute('text', this.heading);
    this.#heading = heading;

    const head = document.createElement('div');
    head.className = 'ss-error-summary-head';
    head.append(createIcon('alert'), heading);

    const list = document.createElement('ul');
    for (const { text, field } of this.#items) {
      const link = document.createElement('a');
      link.href = `#${field}`;
      link.tabIndex = 0;
      link.textContent = text;
      link.addEventListener('click', (event) => this.#follow(event, field));
      const item = document.createElement('li');
      item.append(link);
      list.append(item);
    }

    const frame = document.createElement('div');
    frame.className = 'ss-error-summary';
    frame.append(head, list);
    this.replaceChildren(frame);
  }

  #follow(event: Event, field: string): void {
    const target = document.getElementById(field);
    if (target === null) return;
    event.preventDefault();
    target.focus();
  }
}

export function defineSsErrorSummary(): void {
  if (!customElements.get('ss-error-summary')) customElements.define('ss-error-summary', SsErrorSummary);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-error-summary': SsErrorSummary;
  }
}
