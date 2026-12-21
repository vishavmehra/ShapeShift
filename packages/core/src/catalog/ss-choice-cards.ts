/**
 * <ss-choice-cards [heading-level="2|3"] [labelled-by="id"]>   + the `items` property
 *
 * Contract: docs/accessibility.md §5.2, markup per §8B. Light DOM. Renders a <ul> of <li>; each
 * <li> holds a heading (ss-heading, h2 or h3), its detail lines, and ONE ss-button
 * ("Choose <name>") that names the option and is described by the heading.
 *
 *  - The whole card is NOT clickable: one real button per card, so there is no nested
 *    interactive content and no accidental activation (§5.2 Notes).
 *  - Keyboard: Tab moves between the buttons; Enter and Space are native (ss-button).
 *  - Pressing a button fires CustomEvent('ss-choose', { detail: { value }, bubbles: true }).
 *  - The solver caps the list at CARDS_MAX and adds ss-more (config-and-thresholds.md §4); this
 *    component renders what it is given.
 *  - `items` is set as a property by the renderer, shaped like the ScreenPlan item template
 *    (api-contracts.md §5): { value, title, lines, button }, all resolved text (R4: textContent
 *    only). Hidden-details counts and "More" are other components' business.
 *  - The <ul> carries role="list": list-style: none makes Safari drop list semantics.
 *    VERIFY IN SCREEN READER: VoiceOver + Safari still announces "list, n items".
 */
import { dispatchChoose, uniqueId } from './field-parts';

export interface ChoiceCard {
  readonly value: string;
  /** Option name, shown as the card heading. */
  readonly title: string;
  /** Detail lines (price, features), one paragraph each. */
  readonly lines: readonly string[];
  /** Full button label, for example "Choose Garden room". */
  readonly button: string;
}

export class SsChoiceCards extends HTMLElement {
  static readonly observedAttributes = ['heading-level', 'labelled-by'];

  readonly #id = uniqueId('ss-choice-cards');
  readonly #list = document.createElement('ul');
  #items: readonly ChoiceCard[] = [];

  get items(): readonly ChoiceCard[] {
    return this.#items;
  }
  set items(next: readonly ChoiceCard[]) {
    this.#items = next;
    if (this.isConnected) this.#render();
  }

  override focus(options?: FocusOptions): void {
    this.#list.querySelector<HTMLElement>('ss-button')?.focus(options);
  }

  connectedCallback(): void {
    this.#list.setAttribute('role', 'list');
    this.replaceChildren(this.#list);
    this.#render();
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#render();
  }

  #render(): void {
    const level = this.getAttribute('heading-level') === '3' ? '3' : '2';
    const labelledBy = this.getAttribute('labelled-by');
    if (labelledBy === null || labelledBy === '') this.#list.removeAttribute('aria-labelledby');
    else this.#list.setAttribute('aria-labelledby', labelledBy);
    this.#list.replaceChildren(
      ...this.#items.map((item, index) => this.#card(item, `${this.#id}-${index}`, level)),
    );
  }

  #card(item: ChoiceCard, headingId: string, level: string): HTMLLIElement {
    const li = document.createElement('li');
    const heading = document.createElement('ss-heading');
    heading.id = headingId;
    heading.setAttribute('level', level);
    heading.setAttribute('text', item.title);
    li.append(heading);
    for (const line of item.lines) {
      const p = document.createElement('p');
      p.textContent = line;
      li.append(p);
    }
    const button = document.createElement('ss-button');
    button.setAttribute('label', item.button);
    button.setAttribute('described-by', headingId);
    button.addEventListener('click', () => dispatchChoose(this, item.value));
    li.append(button);
    return li;
  }
}

export function defineSsChoiceCards(): void {
  if (!customElements.get('ss-choice-cards')) customElements.define('ss-choice-cards', SsChoiceCards);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-choice-cards': SsChoiceCards;
  }
}
