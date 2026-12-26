// BROWSER ONLY. Watches for the runtime's confirmation dialog (the catalog's <ss-dialog-presenter> puts one native
// <dialog> in the page while it asks) and tells the confirm ladder when it opens (with its two visible button labels)
// and when it closes, by any means (ladder.ts: `dialog: null`). Also gives the ladder the two ways to answer it:
// a click on the dialog's own real buttons, the same click a pointer makes, so what the visitor said and what the
// runtime hears are the same thing (D-48: a synthetic click on the dialog is not filtered; head dwell is, by
// `data-ss-no-dwell`). The decline button is first in the dialog and the accept button carries `data-ss-no-dwell`
// (catalog/ss-dialog-presenter.ts); this file reads that shape and nothing else, so a dialog that does not have it
// is simply not seen and the ladder stays where it is, which is the safe side (voice cannot confirm what it cannot see).
import type { DialogView } from './ladder';

export interface DialogWatch {
  /** Click the open dialog's accept button. Nothing happens when none is open. */
  accept(): void;
  decline(): void;
  stop(): void;
}

const labelOf = (el: Element): string => (el.getAttribute('label') ?? el.textContent ?? '').trim();

export function watchDialog(doc: Document, onView: (view: DialogView | null) => void): DialogWatch {
  let current: { readonly accept: HTMLElement; readonly decline: HTMLElement } | undefined;

  function look(): void {
    // A dialog that needs the visitor's real tap (the partner-window prompt: a browser opens a window only for a real click,
    // B-02) is not one voice may answer: it is not seen, so the ladder stays idle and no Talk is offered in it.
    const dialog = doc.querySelector('ss-dialog-presenter dialog:not([data-ss-real-gesture])');
    const accept = dialog?.querySelector<HTMLElement>('.ss-dialog-actions ss-button[data-ss-no-dwell]') ?? null;
    const decline = dialog?.querySelector<HTMLElement>('.ss-dialog-actions ss-button:not([data-ss-no-dwell]):not([data-ss-input-action])') ?? null;
    if (accept === null || decline === null) {
      if (current !== undefined) onView(null);
      current = undefined;
      return;
    }
    if (current?.accept === accept && current.decline === decline) return;
    current = { accept, decline };
    onView({ accept: labelOf(accept), decline: labelOf(decline) });
  }

  // The click is the same one a pointer makes, so the presenter's arming window (NEW-16) can ignore it: then the dialog is still
  // there, and the ladder, which has just left `confirming`, is told about it again so the visitor can say it once more.
  function press(which: 'accept' | 'decline'): void {
    const view = current;
    if (view === undefined) return;
    view[which].click();
    if (view[which].isConnected) onView({ accept: labelOf(view.accept), decline: labelOf(view.decline) });
  }

  const observer = new MutationObserver(look);
  observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ss-real-gesture'] });
  look(); // a dialog that was already open when voice was switched on
  return {
    accept: () => press('accept'),
    decline: () => press('decline'),
    stop() {
      observer.disconnect();
      current = undefined;
    },
  };
}
