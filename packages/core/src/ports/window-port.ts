// Window port (flow S-31, architecture §7, gap A-026). The runtime's `setActionWindowPrompt` hook is asked
// when a listed site's own page has to open in a window: a partner's change the visitor must finish there,
// or a bridge frame the browser would not load. The runtime's own prompt is a chat message; this one asks
// with the catalog dialog, opens the window from the visitor's click and adds one hint to its URL: the
// visitor's preset FAMILY (`?ss_preset=lean|large-simple|one-step`), only when the visitor shares one, and
// only after the dialog said so in words (privacy §10C: a preset word may leave the device only visibly).
//  - Fail-closed. A URL that is not a listed site's origin, a copy key that does not resolve and any answer
//    other than the accept button reject the prompt. The runtime reports a rejection as "Action window
//    cancelled; action not started." and starts nothing.
//  - The window opens in the same task as the click (B-01): the dialog's accept button is a native button, and
//    its promise resolves inside that click, so `window.open` runs while the click's user activation is live.
//    A blocked popup asks again, and each ask is a new click: nothing is retried on its own.
//  - Only a site can import `runtime/action-transport.js`, so the site passes `setPrompt` in. Core imports no runtime.
import type { DialogRequest } from '../catalog/ss-dialog-presenter';
import { PRESET_FAMILIES, type PresetFamily } from '../types/profile';
import type { RuntimeActionWindowPrompt, RuntimeActionWindowRequest } from '../types/presenter';
import { findDialogHost, type DialogHost } from './dialog-host';
import { visible, type CopyText } from './dialog-presenters';

/** The query parameter that carries the hint. Its value is one of `PRESET_FAMILIES`, never anything else. */
export const PRESET_PARAM = 'ss_preset';

// A fact about the pinned runtime's own popup (ui.js:1022, action-transport.js:72), not a tunable. The window
// must keep its opener: the runtime talks to the bridge page it shows by `postMessage` on the handle we return.
export const POPUP_FEATURES = 'popup,width=700,height=650';

const CANCELLED = 'Action window cancelled; action not started.';

export interface WindowPortOptions {
  /**
   * `setActionWindowPrompt` of `runtime/action-transport.js`, handed in by the site.
   * VERIFY IN RUNTIME: it takes the prompt, or a falsy value to go back to the transport's own dialog
   * (`if (actionWindowPrompt)`, action-transport.js:62). The pinned runtime has no getter, so the prompt it had
   * (the chat message of ui.js:1002) cannot be put back: `detach` gives the transport's own dialog.
   */
  readonly setPrompt: (prompt: RuntimeActionWindowPrompt | null) => void;
  /** Core keys `window.*`. */
  readonly copy: CopyText;
  /** Listed origin to the name shown to the visitor. A URL on any other origin is refused. */
  readonly peers: ReadonlyMap<string, string>;
  /** The visitor's preset family right now, or nothing when they share none. Anything outside the closed list is dropped. */
  readonly preset?: () => string | undefined;
  /** Where the dialog is. Default: the page's `<ss-dialog-presenter>`. */
  readonly host?: () => DialogHost | null;
  /** `window.open`. Default: the page's. */
  readonly open?: (url: string, target: string, features: string) => Window | null;
  /** Used when there is no dialog host or it fails; absent, those cases reject. */
  readonly fallback?: RuntimeActionWindowPrompt;
}

export interface WindowPort {
  /** The transport's own dialog is asked again. */
  detach(): void;
}

const isFamily = (v: unknown): v is PresetFamily => (PRESET_FAMILIES as readonly unknown[]).includes(v);

/** The URL with the hint set (replacing one that was there). A value outside the closed list adds nothing. */
export function withPreset(url: string, family: unknown): string {
  if (!isFamily(family)) return url;
  const u = new URL(url);
  u.searchParams.set(PRESET_PARAM, family);
  return u.href;
}

/** The URL if it is a listed site's, else a refusal. The runtime computed `origin` from the URL; both must agree. */
function listed(request: RuntimeActionWindowRequest, peers: ReadonlyMap<string, string>): { url: URL; name: string } {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    throw new Error(CANCELLED);
  }
  const name = peers.get(url.origin);
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== request.origin || name === undefined) {
    throw new Error(CANCELLED);
  }
  return { url, name };
}

export function createWindowPrompt(o: WindowPortOptions): RuntimeActionWindowPrompt {
  const open = o.open ?? ((url, target, features) => window.open(url, target, features));
  const need = (key: string, values?: Record<string, string>): string => {
    const text = o.copy(key, values);
    if (text === undefined) throw new Error(`copy: no text for ${key}`);
    return text;
  };

  /** One question. Resolves true only on the accept button. */
  async function ask(host: DialogHost, request: DialogRequest, signal: AbortSignal): Promise<boolean> {
    const stop = (): void => host.dismiss(); // the runtime gave up: close our dialog, which answers "decline"
    signal.addEventListener('abort', stop, { once: true });
    try {
      return (await host.present(request)) === 'accept' && !signal.aborted;
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }

  return async (request) => {
    // VERIFY IN RUNTIME: `signal` is undefined when the transport asks without one (action-transport.js:160, `connect(true)`).
    const signal = (request.signal as AbortSignal | undefined) ?? new AbortController().signal;
    const { url, name } = listed(request, o.peers);
    const host = (o.host ?? (() => findDialogHost()))();
    const family = o.preset?.();
    const target = withPreset(url.href, family);
    try {
      if (host === null) throw new Error('no dialog host');
      const shown = visible(name);
      const first: DialogRequest = {
        heading: need('window.heading', { peer: shown }),
        paragraphs: [
          need('window.body', { peer: shown }),
          need('window.origin', { origin: visible(url.host) }),
          ...(isFamily(family) ? [need('window.preset', { preset: family })] : []),
        ],
        declineLabel: need('window.decline'),
        acceptLabel: need('window.accept'),
        realGesture: true, // accepting opens a window: a browser allows that only for a real tap or key, so voice and head dwell skip this dialog (B-02)
      };
      let asked = first;
      for (;;) {
        if (signal.aborted || !(await ask(host, asked, signal))) throw new Error(CANCELLED);
        const popup = open(target, '_blank', POPUP_FEATURES);
        if (popup !== null) return popup;
        // Blocked: say so and ask again. The next window needs another click.
        asked = { ...first, paragraphs: [...(first.paragraphs ?? []), need('window.blocked')] };
      }
    } catch (error) {
      if (error instanceof Error && error.message === CANCELLED) throw error;
      if (o.fallback === undefined) throw new Error(CANCELLED);
      return o.fallback(request); // no dialog, or a dialog that failed: the runtime's own way
    }
  };
}

/** Puts the prompt on the runtime. Call after `boot()`: `mountApp` installed its own prompt there (ui.js:1002). */
export function installWindowPort(o: WindowPortOptions): WindowPort {
  o.setPrompt(createWindowPrompt(o));
  return { detach: () => o.setPrompt(null) };
}
