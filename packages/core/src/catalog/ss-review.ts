/**
 * <ss-review [heading="..."]> with the `groups` property.
 *
 * Contract: docs/accessibility.md §5.7. Light DOM. Renders an optional <h1> (through
 * <ss-heading level="1">, so it is the step's focus target, flow.md §14) and, per group, an
 * <ss-heading level="2"> with the group's `label` (when it has one: SC 2.4.10 section headings, accessibility.md §9A),
 * one <dl> of term/value pairs and an optional "Change" button.
 *
 *  - I8: every line of every group is rendered, in order. Nothing is dropped, merged, folded
 *    or clipped; there is no "show more" here (more-details is a separate, counted element).
 *  - Prices are plain text with their currency, supplied already formatted. Bold, a rule
 *    above, and the word "Total" mark the total, so emphasis never depends on colour.
 *  - `heading` is resolved copy. Omit it when the plan already has its own ss-heading, so a
 *    screen never carries two h1 elements.
 *  - "Change" is a <button> (it acts in the app, it does not load a URL). Several groups must
 *    not give several buttons with the same name (D-84, SC 2.4.6): when a group has a `label`
 *    ("Guest details") the button reads "Change Guest details" (copy key
 *    action.change.group.label, the group in a placeholder, so a language may reorder it).
 *    Without a `label` the caller's own `changeLabel` is used as given. The visible text is the
 *    whole name (WCAG 2.5.3). Activating it fires `ss-review-change` with detail { group }
 *    (bubbles). The flow, not this element, decides where that goes.
 *  - Assign `groups` to render; assigning again re-renders from scratch.
 *
 * R4: nodes come from createElement/textContent only.
 */
import { copyText, onCatalogCopyChange } from './catalog-copy';
import { buildLineList } from './review-lines';
import type { ReviewLine } from './review-lines';

export type { ReviewLine, ReviewLineKind } from './review-lines';

export interface ReviewGroup {
  /** Stable id; sent back in the change event. */
  readonly id: string;
  readonly lines: readonly ReviewLine[];
  /** Resolved name of the group ("Guest details"). Makes the change button's name unique. */
  readonly label?: string;
  /**
   * Resolved text of this group's change button, used as given when there is no `label` (the
   * generic "Change"). Omit for a group that cannot be changed: it then has no button.
   */
  readonly changeLabel?: string;
}

export const REVIEW_CHANGE_EVENT = 'ss-review-change';

export class SsReview extends HTMLElement {
  static readonly observedAttributes = ['heading'];

  #groups: readonly ReviewGroup[] = [];
  #heading: HTMLElement | null = null;
  #stopWatching: (() => void) | null = null;
  readonly #body = document.createElement('div');

  constructor() {
    super();
    this.#body.className = 'ss-review-groups';
  }

  get groups(): readonly ReviewGroup[] {
    return this.#groups;
  }
  set groups(next: readonly ReviewGroup[]) {
    this.#groups = next;
    this.#renderBody();
  }

  connectedCallback(): void {
    this.#syncHeading();
    this.#renderBody();
    this.append(this.#body);
    this.#stopWatching?.();
    this.#stopWatching = onCatalogCopyChange(() => this.#renderBody()); // the "Change <group>" words
  }

  disconnectedCallback(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#syncHeading();
  }

  /** The step heading takes focus on a screen change (flow.md §14). */
  override focus(options?: FocusOptions): void {
    this.#heading?.focus(options);
  }

  #syncHeading(): void {
    const text = this.getAttribute('heading') ?? '';
    if (text === '') {
      this.#heading?.remove();
      this.#heading = null;
      return;
    }
    if (this.#heading === null) {
      const heading = document.createElement('ss-heading');
      heading.setAttribute('level', '1');
      this.#heading = heading;
      this.prepend(heading);
    }
    this.#heading.setAttribute('text', text);
  }

  #renderBody(): void {
    this.#body.replaceChildren(...this.#groups.map((group) => this.#buildGroup(group)));
  }

  #buildGroup(group: ReviewGroup): HTMLElement {
    const section = document.createElement('div');
    section.className = 'ss-review-group';
    if (group.label !== undefined && group.label !== '') {
      // A group with a name is a section: it gets its own heading below the screen's h1 (SC 2.4.10, accessibility.md §9A).
      const heading = document.createElement('ss-heading');
      heading.setAttribute('level', '2');
      heading.setAttribute('text', group.label);
      section.append(heading);
    }
    section.append(buildLineList(group.lines));
    if (group.changeLabel !== undefined && group.changeLabel !== '') {
      const change = document.createElement('ss-button');
      const name = group.label ?? '';
      change.setAttribute('label', name === '' ? group.changeLabel : copyText('action.change.group.label', [name]));
      change.addEventListener('click', () => {
        this.dispatchEvent(
          new CustomEvent(REVIEW_CHANGE_EVENT, { detail: { group: group.id }, bubbles: true }),
        );
      });
      section.append(change);
    }
    return section;
  }
}

export function defineSsReview(): void {
  if (!customElements.get('ss-review')) customElements.define('ss-review', SsReview);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-review': SsReview;
  }
}
