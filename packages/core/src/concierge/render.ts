// Draws the pieces of one answer into its <article> in the log. BROWSER ONLY. R4: text goes in with
// textContent and nothing else; every word that is not a vetted sentence comes from a copy key.
//  - the first CONCIERGE_MAX_SENTENCES go in the article; the rest sit in an ss-more-details whose summary
//    carries their count (I6: hidden is counted, never silent; prompts §3.5 "5 sentences + More");
//  - a sentence that did not pass shows `conv.sentenceFailed` (once in a row), then the site's own link once;
//  - a SUGGEST id is a button only when the allowlist has it AND a `conv.suggest.<id>` copy key labels it, so
//    the model chooses among copy keys and writes no label of its own; pressing it only reports the choice.
import type { SsLog } from '../catalog/ss-log';
import type { SsMoreDetails } from '../catalog/ss-more-details';
import type { CopyText } from '../ports/dialog-presenters';
import type { SafeText } from '../types';
import type { Piece } from './answer';

export interface Suggest {
  /** A choice was made visible: record it (a ConciergeProposed event). */
  propose(stepId: string): void;
  /** The visitor pressed the button. */
  accept(stepId: string): void;
}

export interface DataLink {
  readonly href: string;
  readonly label: SafeText;
}

export interface ViewDeps {
  readonly log: SsLog;
  readonly article: HTMLElement;
  readonly copy: CopyText;
  readonly maxSentences: number;
  readonly suggest?: Suggest | undefined;
  readonly dataLink?: DataLink | undefined;
  /** Each vetted sentence, as it is handed to the log: the seam for speech output (the shell wires it; never a failed one). */
  readonly onSentence?: ((text: SafeText) => void) | undefined;
}

export interface AnswerView {
  piece(piece: Piece): void;
  /** A line of the site's own wording after the answer ("busy", "unavailable", "no answer"). */
  note(key: string): void;
}

/** A link is shown only to somewhere on this site: the shell supplies it, but a wrong value must not become a leak. */
function sameSite(href: string): boolean {
  try {
    return new URL(href, document.baseURI).origin === document.location.origin;
  } catch {
    return false;
  }
}

export function createView(d: ViewDeps): AnswerView {
  let shown = 0;
  let hidden = 0;
  let more: SsMoreDetails | null = null;
  let lastFailed = false;
  let linked = false;

  const paragraph = (text: string, note = false): HTMLParagraphElement => {
    const p = document.createElement('p');
    p.textContent = text;
    if (note) p.setAttribute('data-ss-note', '');
    return p;
  };

  /** Inside the cap: in the article, announced. Beyond it: inside the counted disclosure, collapsed. */
  function place(p: HTMLParagraphElement): void {
    if (shown < d.maxSentences) {
      d.log.add(d.article, p);
      shown += 1;
      return;
    }
    hidden += 1;
    if (more === null) {
      more = document.createElement('ss-more-details');
      d.log.add(d.article, more);
    }
    more.setAttribute('count', String(hidden));
    more.setAttribute('text', d.copy('conv.more', { count: hidden }) ?? '');
    more.append(p);
  }

  function link(): void {
    const { dataLink } = d;
    if (linked || dataLink === undefined || !sameSite(dataLink.href)) return;
    linked = true;
    const p = document.createElement('p');
    const a = document.createElement('a');
    a.href = dataLink.href;
    a.textContent = dataLink.label;
    p.append(a);
    d.log.add(d.article, p);
  }

  function suggest(id: string): void {
    const label = d.copy(`conv.suggest.${id}`);
    if (d.suggest === undefined || label === undefined) return;
    const button = document.createElement('ss-button');
    button.setAttribute('label', label);
    button.setAttribute('variant', 'secondary');
    const { suggest: choice } = d;
    button.addEventListener('click', () => choice.accept(id));
    choice.propose(id);
    d.log.add(d.article, button);
  }

  return {
    piece(piece) {
      if (piece.kind === 'suggest') return suggest(piece.id);
      if (piece.kind === 'sentence') {
        lastFailed = false;
        d.onSentence?.(piece.text);
        return place(paragraph(piece.text));
      }
      if (lastFailed) return; // one notice per run of failures, not one per sentence
      lastFailed = true;
      place(paragraph(d.copy('conv.sentenceFailed') ?? '', true));
      link();
    },
    note(key) {
      const text = d.copy(key);
      if (text !== undefined) d.log.add(d.article, paragraph(text, true));
    },
  };
}
