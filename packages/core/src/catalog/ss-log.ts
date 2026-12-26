/**
 * <ss-log label="Answers">
 *
 * The Concierge's log (docs/accessibility.md §5.10, flow.md §14). Light DOM:
 *   <ss-log><h2 id>label</h2><section role="log" aria-labelledby><article aria-labelledby>
 *     <h3 id>the question</h3><p>sentence</p><p>sentence</p> ...</article></section></ss-log>
 *
 *  - Only the log is live (role="log": polite, additions only, not atomic). It exists, empty, from the
 *    moment the element connects, and nothing is added until it has been in the tree for two frames (as
 *    ss-status does, D-53), so what is added later is announced.
 *  - Sentence by sentence: `add()` appends one node at a time, at least `minGapMs` apart (config §10B
 *    ANNOUNCE_MIN_GAP_MS: screen readers drop rapid updates). Nothing is dropped; they queue in order.
 *  - Never at the same moment as a screen change: `hush()` holds every addition for the gap, and the
 *    shell calls it right after it moves focus to the new h1, in the same task, so the gap is measured
 *    from the focus (flow.md §14: a new step is read by focus, not by a live region).
 *  - The log never takes focus and never scrolls the page.
 *
 * Callers pass already-resolved text; nodes are built with createElement and textContent only (R4).
 *
 * VERIFY IN SCREEN READER: an <article> added with its <h3> is read once, then each <p> added later is
 * read once, in NVDA, JAWS, VoiceOver and TalkBack; and that the gap is long enough that a new step's h1 is
 * heard first. Playwright proves the order of changes in the tree, not what a screen reader says.
 */
import { uniqueId } from './field-parts';

export class SsLog extends HTMLElement {
  static readonly observedAttributes = ['label'];

  /** Set once by defineSsLog(); the engine passes T.ANNOUNCE_MIN_GAP_MS (the catalog may not import the engine). */
  static minGapMs = 0;

  readonly #title = document.createElement('h2');
  readonly #log = document.createElement('section');
  readonly #queue: { readonly parent: Node; readonly node: Node }[] = [];
  #seen = false;
  #frame = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #lastAt = Number.NEGATIVE_INFINITY;
  #quietUntil = Number.NEGATIVE_INFINITY;

  get label(): string {
    return this.getAttribute('label') ?? '';
  }
  set label(value: string) {
    this.setAttribute('label', value);
  }

  /** The live region itself, for tests. */
  get log(): HTMLElement {
    return this.#log;
  }

  /** Milliseconds until an addition could be shown: the pacing gap and any quiet window. 0: now. */
  get waitMs(): number {
    return Math.max(0, this.#lastAt + SsLog.minGapMs - performance.now(), this.#quietUntil - performance.now());
  }

  /** Starts an answer: an <article> named by `heading` (the question). Its heading arrives with it, in order. */
  open(heading: string): HTMLElement {
    const article = document.createElement('article');
    const title = document.createElement('h3');
    title.id = uniqueId('ss-log-q');
    title.textContent = heading;
    article.setAttribute('aria-labelledby', title.id);
    article.append(title);
    this.#enqueue(this.#log, article);
    return article;
  }

  /** Adds `node` to `parent` (an article from open(), or a node inside one) after everything queued before it. */
  add(parent: Node, node: Node): void {
    this.#enqueue(parent, node);
  }

  /** Nothing is added for the next `ms` (default: the pacing gap). Called when the screen changes. */
  hush(ms: number = SsLog.minGapMs): void {
    this.#quietUntil = Math.max(this.#quietUntil, performance.now() + ms);
  }

  connectedCallback(): void {
    if (this.#log.parentNode === null) {
      this.#title.id = uniqueId('ss-log-h');
      this.#log.setAttribute('role', 'log');
      this.#log.setAttribute('aria-labelledby', this.#title.id);
      this.#sync();
      this.replaceChildren(this.#title, this.#log);
    }
    if (!this.#seen) this.#waitUntilSeen();
  }

  attributeChangedCallback(): void {
    this.#sync();
  }

  disconnectedCallback(): void {
    cancelAnimationFrame(this.#frame);
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#seen = false;
  }

  #sync(): void {
    this.#title.textContent = this.label;
  }

  #waitUntilSeen(): void {
    this.#frame = requestAnimationFrame(() => {
      this.#frame = requestAnimationFrame(() => {
        this.#seen = true;
        this.#drain();
      });
    });
  }

  #enqueue(parent: Node, node: Node): void {
    this.#queue.push({ parent, node });
    this.#drain();
  }

  #drain(): void {
    if (!this.#seen || this.#timer !== null) return;
    const job = this.#queue[0];
    if (job === undefined) return;
    const wait = this.waitMs;
    if (wait > 0) {
      // Timers can fire a hair early: waitMs is read again when this one fires.
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.#drain();
      }, wait);
      return;
    }
    this.#queue.shift();
    job.parent.appendChild(job.node);
    this.#lastAt = performance.now();
    this.#drain();
  }
}

export function defineSsLog(minGapMs: number): void {
  if (customElements.get('ss-log')) return;
  SsLog.minGapMs = minGapMs;
  customElements.define('ss-log', SsLog);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-log': SsLog;
  }
}
