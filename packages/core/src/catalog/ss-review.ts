/**
 * <ss-review [heading="..."]> with the `groups` property.
 *
 * Contract: docs/accessibility.md §5.7. Light DOM. Renders an optional <h1> (through
 * <ss-heading level="1">, so it is the step's focus target, flow.md §14) and, per group, one
 * <dl> of term/value pairs followed by an optional "Change" button.
 *
 *  - I8: every line of every group is rendered, in order. Nothing is dropped, merged, folded
 *    or clipped; there is no "show more" here (more-details is a separate, counted element).
 *  - Prices are plain text with their currency, supplied already formatted. Bold, a rule
 *    above, and the word "Total" mark the total, so emphasis never depends on colour.
 *  - `heading` is resolved copy. Omit it when the plan already has its own ss-heading, so a
 *    screen never carries two h1 elements.
 *  - "Change" is a <button> (it acts in the app, it does not load a URL), labelled by the
 *    caller ("Change name and email") so the visible text names the group (WCAG 2.5.3).
 *    Activating it fires `ss-review-change` with detail { group } (bubbles). The flow, not
 *    this element, decides where that goes.
 *  - Assign `groups` to render; assigning again re-renders from scratch.
 *
 * R4: nodes come from createElement/textContent only.
 */
import { buildLineList } from './review-lines';
import type { ReviewLine } from './review-lines';

export type { ReviewLine, ReviewLineKind } from './review-lines';

export interface ReviewGroup {
  /** Stable id; sent back in the change event. */
  readonly id: string;
  readonly lines: readonly ReviewLine[];
  /** Resolved label of this group's change button. Omit for a group that cannot be changed. */
  readonly changeLabel?: string;
}

export const REVIEW_CHANGE_EVENT = 'ss-review-change';

export class SsReview extends HTMLElement {
  static readonly observedAttributes = ['heading'];

  #groups: readonly ReviewGroup[] = [];
  #heading: HTMLElement | null = null;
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
    section.append(buildLineList(group.lines));
    if (group.changeLabel !== undefined && group.changeLabel !== '') {
      const change = document.createElement('ss-button');
      change.setAttribute('label', group.changeLabel);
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
