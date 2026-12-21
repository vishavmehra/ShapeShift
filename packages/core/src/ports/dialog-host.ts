// Finds the page's <ss-dialog-presenter>, the catalog element that shows the confirm and consent
// dialogs. The ports use only its public API: present(request) and dismiss().
import type { DialogDecision, DialogRequest } from '../catalog/ss-dialog-presenter';

export interface DialogHost {
  present(request: DialogRequest): Promise<DialogDecision>;
  /** Closes the open dialog as a refusal. */
  dismiss(): void;
}

const TAG = 'ss-dialog-presenter';

/**
 * The element already on the page, or (with `create`) a new one appended to <body> when the
 * catalog has defined it. Null when there is no document, or the element is not defined
 * (registerCatalog not run): the ports then show the runtime's own dialogs.
 */
export function findDialogHost(create = true): DialogHost | null {
  if (typeof document === 'undefined') return null;
  let el: Element | null = document.querySelector(TAG);
  if (create && el === null && customElements.get(TAG) !== undefined) {
    el = document.createElement(TAG);
    document.body.append(el);
  }
  const host = el as Partial<DialogHost> | null;
  return host !== null && typeof host.present === 'function' && typeof host.dismiss === 'function'
    ? (host as DialogHost)
    : null;
}
