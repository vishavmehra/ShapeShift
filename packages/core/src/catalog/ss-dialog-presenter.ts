/**
 * <ss-dialog-presenter> with `present(request)`: the confirm and consent dialog.
 *
 * Contract: docs/accessibility.md §5.8, §8C, flow.md §14. The confirm and consent ports
 * (packages/core/src/ports/) drive it; this file imports nothing from them or from the
 * runtime. The ports resolve copy, call present(), and map the answer to what the runtime
 * wants (docs/api-contracts.md §10E).
 *
 *  - ONE native <dialog>, opened with showModal() (focus trap and inert background are the
 *    browser's), named by aria-labelledby -> its h2 and described by aria-describedby -> ONE
 *    wrapper holding the sentence, the review lines and the quote, so the body is read on open
 *    (D-82). It stays role=dialog, not alertdialog; the screen reader matrix revisits that.
 *    VERIFY IN SCREEN READER: the description is read when the dialog opens with focus on the h2
 *    (NVDA + Firefox/Chrome, JAWS, VoiceOver + Safari).
 *  - Focus goes to the h2 on open (never to "Yes"/"Allow"); on close it returns to the
 *    opener, if that element is still in the page (flow.md §14). The opener is the focused element or, when a
 *    press did not focus it (WebKit, a script click), the last control pressed (dialog-opener.ts). When it is gone
 *    the flow moves focus to the new screen's h1 after the returned promise settles.
 *  - `realGesture` marks the <dialog> data-ss-real-gesture: its accept opens a window, which a browser allows only for
 *    a real tap or key, so voice and the head pointer leave it alone (shell-hook.txt item 8).
 *  - "No / Don't allow" is FIRST in the DOM and in reading order; there is no default button
 *    (nothing is autofocused, no <form method="dialog">, no submit button); the two buttons
 *    are separated by at least twice the mode gap (components-dialog.css).
 *  - Esc, a close from any other source, removal of this element and dismiss() all resolve
 *    'decline'. Only a click on the accept button resolves 'accept': fail closed.
 *  - The accept button sits under data-ss-no-dwell: dwell activation must never accept
 *    (accessibility.md §5.8). Contract for the head adapter: skip any target for which
 *    target.closest('[data-ss-no-dwell]') is not null.
 *    VERIFY IN INPUT: the head pointer adapter does not exist yet; honour that attribute.
 *  - Armed after DIALOG_ARM_MS (NEW-16): a click on either button in the first 500 ms after the dialog opens is ignored, not
 *    queued, whoever made it (touch, key, switch, a head dwell, a voice "yes": they all end as a click on the real button).
 *    A held key (event.repeat) never presses a button. No countdown, no visual change, focus as before. Esc is not a press.
 *  - One dialog at a time: a second present() while one is open rejects (the port then falls
 *    back to the runtime's own dialog, architecture.md §6).
 *
 * VERIFY IN BROWSER: the focus the browser puts on a dialog child is replaced by an explicit
 * heading.focus() right after showModal(); covered by ss-dialog-presenter.pw.ts.
 *
 * R4: all text through textContent; strings arrive resolved (never a model's string, I4).
 */
import { DIALOG_ARM_MS } from '../config/thresholds';
import { createArm, type Arm } from './dialog-arm';
import { returnTarget, trackPresses } from './dialog-opener';
import { buildLineList } from './review-lines';
import type { ReviewLine } from './review-lines';

export type DialogDecision = 'accept' | 'decline';

export interface DialogRequest {
  /** Resolved dialog heading (an h2), for example "Book this room?". */
  readonly heading: string;
  /** Resolved paragraphs shown under the heading. */
  readonly paragraphs?: readonly string[];
  /** Every review line the visitor must see before saying yes (I8). Rendered in order. */
  readonly lines?: readonly ReviewLine[];
  /** Consent only: the exact text the peer will receive, shown verbatim in a bordered box. */
  readonly quote?: string;
  /** The safe choice, for example "No, go back" or "Don't allow". Placed first. */
  readonly declineLabel: string;
  /** The affirmative choice, for example "Yes, book it" or "Allow". Placed second. */
  readonly acceptLabel: string;
  /** Element to refocus on close. Defaults to the element focused when present() is called (dialog-opener.ts). */
  readonly opener?: HTMLElement | null;
  /** Accepting opens a browser window, so only a real tap, click or key may do it: voice and head dwell skip this dialog. */
  readonly realGesture?: boolean;
}

export type DialogRefusal = 'busy' | 'not-connected' | 'invalid-request';

/** present() rejects with this; the port treats any rejection as "presenter failed". */
export class DialogPresenterError extends Error {
  readonly reason: DialogRefusal;
  constructor(reason: DialogRefusal) {
    super(`ss-dialog-presenter: ${reason}`);
    this.name = 'DialogPresenterError';
    this.reason = reason;
  }
}

let dialogCounter = 0;

function paragraph(text: string): HTMLParagraphElement {
  const p = document.createElement('p');
  p.textContent = text;
  return p;
}

function button(label: string): HTMLElement {
  const b = document.createElement('ss-button');
  b.setAttribute('label', label);
  return b;
}

/**
 * Every line must be real text. A boolean false or an undefined that slipped through would print
 * as "false" or hide a line the visitor must see (I8), so such a request is refused outright and
 * the port falls back to the runtime's own dialog.
 */
function printable(request: DialogRequest): boolean {
  const lines: readonly unknown[] = request.lines ?? [];
  return lines.every((line) => {
    const { term, value } = (line ?? {}) as { term?: unknown; value?: unknown };
    return typeof term === 'string' && typeof value === 'string';
  });
}

interface Built {
  readonly dialog: HTMLDialogElement;
  readonly heading: HTMLHeadingElement;
  readonly decline: HTMLElement;
  readonly accept: HTMLElement;
}

function build(request: DialogRequest): Built {
  dialogCounter += 1;
  const dialog = document.createElement('dialog');
  const heading = document.createElement('h2');
  heading.id = `ss-dialog-${dialogCounter}-h`;
  heading.tabIndex = -1;
  heading.setAttribute('autofocus', '');
  heading.textContent = request.heading;
  dialog.setAttribute('aria-labelledby', heading.id);
  if (request.realGesture === true) dialog.setAttribute('data-ss-real-gesture', '');
  dialog.append(heading);
  const body = document.createElement('div');
  body.className = 'ss-dialog-body';
  body.id = `ss-dialog-${dialogCounter}-b`;
  for (const text of request.paragraphs ?? []) body.append(paragraph(text));
  if (request.lines !== undefined && request.lines.length > 0) body.append(buildLineList(request.lines));
  if (request.quote !== undefined && request.quote !== '') {
    const quote = document.createElement('blockquote');
    quote.className = 'ss-dialog-quote';
    quote.textContent = request.quote;
    body.append(quote);
  }
  if (body.childElementCount > 0) {
    dialog.setAttribute('aria-describedby', body.id);
    dialog.append(body);
  }
  const decline = button(request.declineLabel);
  const accept = button(request.acceptLabel);
  accept.setAttribute('data-ss-no-dwell', '');
  const actions = document.createElement('div');
  actions.className = 'ss-dialog-actions';
  actions.append(decline, accept); // safe choice first
  dialog.append(actions);
  return { dialog, heading, decline, accept };
}

export class SsDialogPresenter extends HTMLElement {
  #settle: ((decision: DialogDecision) => void) | null = null;
  #arm: Arm | null = null;

  /** True while a dialog is on screen. */
  get isOpen(): boolean {
    return this.#settle !== null;
  }

  /** True when a dialog is open and its buttons answer (the arming window has passed). For tests and the shell's own waits; never shown. */
  get armed(): boolean {
    return this.#arm?.ready === true;
  }

  present(request: DialogRequest): Promise<DialogDecision> {
    if (!this.isConnected) return Promise.reject(new DialogPresenterError('not-connected'));
    if (this.#settle !== null) return Promise.reject(new DialogPresenterError('busy'));
    if (request.heading === '' || request.declineLabel === '' || request.acceptLabel === '' || !printable(request)) {
      return Promise.reject(new DialogPresenterError('invalid-request'));
    }
    const opener = request.opener !== undefined ? request.opener : returnTarget();
    const { dialog, heading, decline, accept } = build(request);

    const arm = createArm(() => performance.now(), DIALOG_ARM_MS);
    return new Promise<DialogDecision>((resolve, reject) => {
      let done = false;
      const settle = (decision: DialogDecision): void => {
        if (done) return;
        done = true;
        this.#settle = null;
        this.#arm = null;
        if (dialog.open) dialog.close();
        dialog.remove();
        if (opener?.isConnected === true) opener.focus();
        resolve(decision);
      };
      decline.addEventListener('click', () => {
        if (arm.ready) settle('decline');
      });
      accept.addEventListener('click', () => {
        if (arm.ready) settle('accept');
      });
      dialog.addEventListener(
        'keydown',
        (event) => {
          if (event.repeat) event.preventDefault(); // a held Enter is not a second press
        },
        true,
      );
      // Esc fires cancel, then close. Any close that did not come from the accept button is a no.
      dialog.addEventListener('close', () => settle('decline'));
      this.#settle = settle;
      this.#arm = arm;
      this.append(dialog);
      try {
        dialog.showModal();
        arm.start();
        heading.focus();
      } catch (error) {
        done = true;
        this.#settle = null;
        this.#arm = null;
        dialog.remove();
        reject(error instanceof Error ? error : new DialogPresenterError('invalid-request'));
      }
    });
  }

  /** Closes the open dialog as a refusal (for example a timeout owned by the port). */
  dismiss(): void {
    this.#settle?.('decline');
  }

  disconnectedCallback(): void {
    this.dismiss();
  }
}

export function defineSsDialogPresenter(): void {
  trackPresses(); // before any dialog can open: the element is created lazily, after the click that asks for it
  if (!customElements.get('ss-dialog-presenter')) {
    customElements.define('ss-dialog-presenter', SsDialogPresenter);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-dialog-presenter': SsDialogPresenter;
  }
}
