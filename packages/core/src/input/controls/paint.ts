// BROWSER ONLY. Puts a `ControlView` on the page, and changes it in place when the view changes. The elements are
// made once and reused (a button keeps its place, so a focused "Talk" that becomes "Done" is still focused), the status
// line is one live region that exists before its first message, and every word goes in with textContent (R4).
// The live region stays empty until the visitor presses a button in the control: the resting line ("Voice is off.") is
// a plain paragraph beside it, so a new screen, which puts the control back in the footer, announces nothing (F11).
// The buttons are the catalog's own `ss-button` (native <button> inside, target size and focus ring from the mode),
// so the controls look and behave like the rest of the page in every mode and theme.
import type { ControlView, CopyLookup, CopyRef } from './control-view';

let counter = 0;

export interface ControlPainter {
  paint(view: ControlView, copy: CopyLookup): void;
  /** The visitor pressed a button here: a resting status is read like any other from now on. */
  engage(): void;
}

export function createControlPainter(host: HTMLElement): ControlPainter {
  const doc = host.ownerDocument;
  counter += 1;
  const statusId = `ss-input-status-${counter}`;
  const lines = doc.createElement('div');
  const line = doc.createElement('div');
  line.id = statusId;
  line.tabIndex = -1; // where focus lands if the button that had it goes away
  const resting = doc.createElement('p'); // the resting status, never announced
  const status = doc.createElement('p'); // the live region: empty until there is news
  status.setAttribute('role', 'status');
  line.append(resting, status);
  let engaged = false;
  const bar = doc.createElement('progress');
  bar.setAttribute('aria-labelledby', statusId);
  bar.max = 1;
  bar.hidden = true;
  const actions = doc.createElement('div');
  host.replaceChildren(lines, line, bar, actions);

  const text = (ref: CopyRef, copy: CopyLookup): string => copy(ref.key, ref.values) ?? '';

  return {
    paint(view, copy) {
      // Paragraphs: reuse by position.
      while (lines.childElementCount > view.lines.length) lines.lastElementChild?.remove();
      while (lines.childElementCount < view.lines.length) lines.append(doc.createElement('p'));
      view.lines.forEach((ref, i) => {
        const p = lines.children[i];
        const next = text(ref, copy);
        if (p !== undefined && p.textContent !== next) p.textContent = next;
      });
      const message = view.status === undefined ? '' : text(view.status, copy);
      const quiet = view.resting === true && !engaged;
      const [into, other] = quiet ? [resting, status] : [status, resting];
      if (other.textContent !== '') other.textContent = '';
      if (into.textContent !== message) into.textContent = message;
      resting.hidden = resting.textContent === ''; // an empty paragraph is not in the accessibility tree
      bar.hidden = view.progress === undefined;
      if (view.progress !== undefined) bar.value = Math.min(1, Math.max(0, view.progress));
      // Buttons: reuse by position; if the one holding focus is dropped, focus goes to the status line, never to <body>.
      while (actions.childElementCount > view.buttons.length) {
        const gone = actions.lastElementChild;
        if (gone !== null && gone.contains(doc.activeElement)) line.focus();
        gone?.remove();
      }
      while (actions.childElementCount < view.buttons.length) actions.append(doc.createElement('ss-button'));
      view.buttons.forEach((b, i) => {
        const el = actions.children[i];
        if (el === undefined) return;
        const label = copy(b.label) ?? '';
        if (el.getAttribute('label') !== label) el.setAttribute('label', label);
        el.setAttribute('data-ss-input-action', b.action);
        el.toggleAttribute('disabled', b.busy === true);
        if (b.busy === true) el.setAttribute('described-by', statusId);
        else el.removeAttribute('described-by');
      });
    },
    engage() {
      engaged = true;
    },
  };
}
