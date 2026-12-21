// Adapters from the catalog dialog (`DialogHost`) to the presenters the confirm and consent ports
// take. Every word on the dialog is a copy key resolved by the injected `copy` (SafeText, R4, I4).
// One exception, by design: the consent `quote` is the exact request the peer will receive, shown
// whole and verbatim as a text node, so the visitor sees what leaves (seams.txt C4, D-49).
// A copy key that does not resolve, or a value that is not text, throws: the port then shows the
// runtime's own dialog rather than a dialog with a line missing (I8).
import type { DialogRequest } from '../catalog/ss-dialog-presenter';
import type { ParamValue } from '../text/format';
import { resolveCopy } from '../text/resolve';
import type { CopyKey, CopyTable, Glossary, SafeText } from '../types/copy';
import type { JsonPrimitive } from '../types/primitives';
import type { ConfirmPresenter, ConfirmRequest, ConsentPresenter } from '../types/presenter';
import type { DialogHost } from './dialog-host';

/** Resolves a copy key (with its parameters) to text, or undefined when the key is unknown. */
export type CopyText = (
  key: string,
  values?: Readonly<Record<string, ParamValue>>,
) => SafeText | undefined;

/** A resolver over one merged copy table (core keys plus the site's), a glossary and a locale. */
export function createCopyText(table: CopyTable, glossary: Glossary, locale: string): CopyText {
  return (key, values = {}) => {
    const result = resolveCopy(table, key as CopyKey, { locale, glossary, values });
    return result.ok ? result.value.text : undefined;
  };
}

function lookup(copy: CopyText) {
  const first = (keys: readonly string[], values?: Readonly<Record<string, ParamValue>>) => {
    for (const key of keys) {
      const text = copy(key, values);
      if (text !== undefined) return text;
    }
    return undefined;
  };
  const need = (keys: readonly string[], values?: Readonly<Record<string, ParamValue>>): SafeText => {
    const text = first(keys, values);
    if (text === undefined) throw new Error(`copy: no text for ${keys[0] ?? ''}`);
    return text;
  };
  return { first, need };
}

/**
 * Control and format characters (bidi overrides, zero-width joiners, tag characters, bells) are
 * shown by code, so nothing a peer sends is invisible to the visitor (D-78). Line breaks and tabs stay.
 */
export const visible = (text: string): string =>
  text.replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, (c) => `[U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}]`);

const cell = (value: JsonPrimitive): string => {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  throw new Error('review value is not text');
};

/**
 * Keys tried, most specific first: `confirm.<action>.heading|body|accept|decline`, then
 * `confirm.heading.<effect>`, `confirm.body.<effect>`, `confirm.accept`, `confirm.decline`.
 * Each key of `reviewDetails` is a copy key for the line's label; its value is the display text
 * the site formatted (prices with their currency). An item for another origin (an allowed peer,
 * D-76) gets only the generic words for its effect and a line naming the host: the site's own
 * wording for `book_room` must not appear on a peer's `book_room`.
 */
export function createDialogConfirm(host: () => DialogHost | null, copy: CopyText): ConfirmPresenter {
  const { first, need } = lookup(copy);
  const requestFor = (r: ConfirmRequest): DialogRequest => {
    if (r.foreign === true) {
      const body = first([`confirm.body.${r.effect}`]);
      return {
        heading: need([`confirm.heading.${r.effect}`]),
        paragraphs: [...(body !== undefined ? [body] : []), need(['confirm.host'], { host: new URL(r.site).host })],
        lines: [],
        declineLabel: need(['confirm.decline']),
        acceptLabel: need(['confirm.accept']),
      };
    }
    const body = first([`confirm.${r.action}.body`, `confirm.body.${r.effect}`]);
    return {
      heading: need([`confirm.${r.action}.heading`, `confirm.heading.${r.effect}`]),
      ...(body !== undefined ? { paragraphs: [body] } : {}),
      lines: Object.entries(r.reviewDetails).map(([label, value]) => ({
        term: need([label]),
        value: cell(value),
      })),
      declineLabel: need([`confirm.${r.action}.decline`, 'confirm.decline']),
      acceptLabel: need([`confirm.${r.action}.accept`, 'confirm.accept']),
    };
  };
  return async (items) => {
    const target = host();
    if (target === null) throw new Error('no dialog host');
    // An action that runs first is said in the words of the dialog after it, never shown alone
    // (D-67, D-91). All dialogs are built before any is shown.
    const requests: DialogRequest[] = [];
    let said: string[] = [];
    for (const r of items) {
      if (r.disclosed === true) {
        said.push(need([`confirm.${r.action}.disclose`, 'confirm.disclose']));
        continue;
      }
      const request = requestFor(r);
      requests.push(said.length > 0 ? { ...request, paragraphs: [...(request.paragraphs ?? []), ...said] } : request);
      said = [];
    }
    if (said.length > 0) throw new Error('an action is disclosed in no dialog');
    for (const request of requests) {
      if ((await target.present(request)) !== 'accept') return false;
    }
    return true;
  };
}

export function createDialogConsent(host: () => DialogHost | null, copy: CopyText): ConsentPresenter {
  const { need } = lookup(copy);
  return async (r) => {
    const target = host();
    if (target === null) throw new Error('no dialog host');
    const request: DialogRequest = {
      heading: need(['consent.heading'], { peer: visible(r.peerName) }),
      paragraphs: [
        need(['consent.body'], { peer: visible(r.peerName) }),
        need(['consent.origin'], { origin: visible(r.peerOrigin) }),
      ],
      quote: visible(r.requestText), // the full text, never cut
      declineLabel: need(['consent.decline']),
      acceptLabel: need(['consent.accept']),
    };
    return (await target.present(request)) === 'accept';
  };
}
