// Finds the page's <ss-dialog-presenter>, the catalog element that shows the confirm and consent
// dialogs. The ports use only its public API: present(request) and dismiss().
import type { DialogDecision, DialogRequest } from '../catalog/ss-dialog-presenter';

/** What the shell sets mode tokens on (the shell's RenderRoot has the same shape). */
export interface TokenTarget {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  readonly style: { setProperty(name: string, value: string): void };
}

export interface DialogHost {
  present(request: DialogRequest): Promise<DialogDecision>;
  /** Closes the open dialog as a refusal. */
  dismiss(): void;
  /**
   * The element itself, when there is one. The dialog lives in <body>, not under the render root, so it
   * does not inherit the mode's tokens (target size, text scale): the shell sets them on it (S2).
   */
  readonly element?: TokenTarget;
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
  const host = el as (Partial<DialogHost> & TokenTarget) | null;
  if (host === null || typeof host.present !== 'function' || typeof host.dismiss !== 'function') return null;
  const { present, dismiss } = host;
  return { present: (r) => present.call(host, r), dismiss: () => dismiss.call(host), element: host };
}
