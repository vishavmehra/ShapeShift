/**
 * <ss-status message="...">
 *
 * Contract: docs/accessibility.md §5.11 and §4. ONE polite live region per element
 * (<div role="status">, implicit aria-live=polite and aria-atomic=true); the app shows at
 * most two live regions per screen (this and the Concierge log).
 *
 *  - The region exists, empty, from the moment the element connects, so later text is
 *    announced. It is never display:none (see components.css).
 *  - Text already in `message` at connect (a renderer sets attributes before it appends) is
 *    NOT written with the region: a live region that holds text when it first enters the
 *    accessibility tree is not announced by most screen readers (SC 4.1.3). The region goes in
 *    empty, and after two animation frames (the browser has built the tree for it) the current
 *    `message` is pushed through the throttle like any update (D-53). Callers need no
 *    special order. `message` changes before that point are folded into the one push.
 *  - `message` is already-resolved copy. Updates are throttled to one per `minGapMs`
 *    (config §10B ANNOUNCE_MIN_GAP_MS) with the newest text winning.
 *  - Text stays until replaced or cleared: no auto-dismiss (accessibility.md §8A).
 *  - Errors on submit and the hold warning are NOT this component (focus summary and an
 *    assertive region respectively; flow.md §14).
 *
 * VERIFY IN SCREEN READER: <div role="status"> announces in NVDA, VoiceOver and TalkBack, and
 * the text pushed two frames after insert is announced (D-53; a frame count, not a time, so no
 * number comes from thresholds.ts).
 * <output> (implicit role status) was not used because the contract names role="status".
 */
import { createLatestThrottle, type LatestThrottle } from './announce-throttle';

export class SsStatus extends HTMLElement {
  static readonly observedAttributes = ['message'];

  /**
   * Set once by defineSsStatus(); the engine passes T.ANNOUNCE_MIN_GAP_MS. Catalog code must
   * not import the engine, so the number is injected at registration, not read from config.
   */
  static minGapMs = 0;

  #region: HTMLDivElement | null = null;
  /** False until the region has been in the tree for two frames; updates are held until then. */
  #seen = false;
  #frame = 0;
  readonly #throttle: LatestThrottle = createLatestThrottle(SsStatus.minGapMs, (text) => {
    const region = this.#region;
    // Same text again would replace the text node and could be announced twice.
    if (region !== null && region.textContent !== text) region.textContent = text;
  });

  get message(): string {
    return this.getAttribute('message') ?? '';
  }
  set message(value: string) {
    this.setAttribute('message', value);
  }

  /** Empties the region immediately and drops any update still waiting for the gap. */
  clear(): void {
    this.removeAttribute('message');
    this.#empty();
  }

  connectedCallback(): void {
    if (this.#region === null) {
      const region = document.createElement('div');
      region.setAttribute('role', 'status');
      this.#region = region;
      this.replaceChildren(region);
    }
    if (!this.#seen) this.#waitUntilSeen();
  }

  attributeChangedCallback(_name: string, _old: string | null, value: string | null): void {
    // Before the region has been seen the text is read once, at the end (see #waitUntilSeen).
    if (this.#region === null || !this.#seen) return;
    if (value === null || value === '') this.#empty();
    else this.#throttle.push(value);
  }

  disconnectedCallback(): void {
    this.#throttle.cancel();
    cancelAnimationFrame(this.#frame);
  }

  #waitUntilSeen(): void {
    this.#frame = requestAnimationFrame(() => {
      this.#frame = requestAnimationFrame(() => {
        this.#seen = true;
        if (this.message !== '') this.#throttle.push(this.message);
      });
    });
  }

  #empty(): void {
    this.#throttle.cancel();
    if (this.#region !== null) this.#region.textContent = '';
  }
}

export function defineSsStatus(minGapMs: number): void {
  if (customElements.get('ss-status')) return;
  SsStatus.minGapMs = minGapMs;
  customElements.define('ss-status', SsStatus);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-status': SsStatus;
  }
}
