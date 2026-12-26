// The Concierge's own corner of the page: a heading, one question field with an Ask button, one place for
// waiting notices, and the log. BROWSER ONLY. R4: every word comes from a copy key; nothing is parsed as markup.
//  - Enter in the field, or the Ask button, asks. Neither moves focus: the answer arrives in the log and the
//    visitor stays on the field (flow.md §14 "Concierge answer: stays on input").
//  - The notice line is visible text. It is a live region (`role="status"`) only when the page has no status
//    region of its own to hand us; with one, that is the region that speaks, so the page keeps its two live
//    regions, the log and the status (MAX_LIVE_REGIONS_PER_SCREEN, config §10B).
import { defineSsLog, type SsLog } from '../catalog/ss-log';
import type { CopyText } from '../ports/dialog-presenters';
import { uniqueId } from '../catalog/field-parts';
import { ANNOUNCE_MIN_GAP_MS } from '../config/thresholds';

export interface Panel {
  readonly root: HTMLElement;
  readonly log: SsLog;
  /** The visible notice line; null clears it. */
  notice(text: string | null): void;
  focus(): void;
}

export interface PanelDeps {
  readonly copy: CopyText;
  readonly maxChars: number;
  /** The page's status region will speak; the notice line stays plain text. */
  readonly pageHasStatus: boolean;
  readonly onAsk: (question: string) => void;
}

const REQUIRED_ELEMENTS = ['ss-text', 'ss-button', 'ss-more-details'] as const;

export function createPanel(d: PanelDeps): Panel {
  defineSsLog(ANNOUNCE_MIN_GAP_MS);
  const missing = REQUIRED_ELEMENTS.filter((tag) => customElements.get(tag) === undefined);
  if (missing.length > 0) throw new Error(`Concierge needs the catalog registered first (missing ${missing.join(', ')})`);

  const word = (key: string): string => {
    const text = d.copy(key);
    if (text === undefined) throw new Error(`Concierge copy key missing: ${key}`);
    return text;
  };

  const root = document.createElement('section');
  root.setAttribute('data-ss-concierge', '');
  const heading = document.createElement('h2');
  heading.id = uniqueId('ss-concierge-h');
  heading.textContent = word('conv.heading');
  root.setAttribute('aria-labelledby', heading.id);

  const field = document.createElement('ss-text');
  field.setAttribute('label', word('conv.input.label'));
  field.setAttribute('name', 'question');
  field.setAttribute('required', '');
  field.setAttribute('autocomplete', 'off');
  const ask = document.createElement('ss-button');
  ask.setAttribute('label', word('conv.input.action'));

  const notice = document.createElement('p');
  notice.setAttribute('data-ss-notice', '');
  if (!d.pageHasStatus) notice.setAttribute('role', 'status');

  const log = document.createElement('ss-log');
  log.setAttribute('label', word('conv.log.label'));
  root.append(heading, field, ask, notice, log);

  const submit = (): void => {
    const text = [...field.value.trim()].slice(0, d.maxChars).join('');
    if (text === '') return;
    field.value = '';
    d.onAsk(text);
    field.focus(); // the button press moved focus; the answer is read from the log, so the visitor stays on the field
  };
  ask.addEventListener('click', submit);
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    submit();
  });

  return {
    root,
    log,
    notice(text) {
      notice.textContent = text ?? '';
    },
    focus: () => field.focus(),
  };
}

/** Once the panel is in the page: the native limit on the field, so typing stops at the cap instead of being cut later. */
export function limitField(root: HTMLElement, maxChars: number): void {
  root.querySelector('input')?.setAttribute('maxlength', String(maxChars));
}
