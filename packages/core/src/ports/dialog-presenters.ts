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

const cell = (value: JsonPrimitive): string => {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  throw new Error('review value is not text');
};

/**
 * Keys tried, most specific first: `confirm.<action>.heading|body|accept|decline`, then
 * `confirm.heading.<effect>`, `confirm.body.<effect>`, `confirm.accept`, `confirm.decline`.
 * Each key of `reviewDetails` is a copy key for the line's label; its value is the display text
 * the site formatted (prices with their currency).
 */
export function createDialogConfirm(host: () => DialogHost | null, copy: CopyText): ConfirmPresenter {
  const { first, need } = lookup(copy);
  const requestFor = (r: ConfirmRequest): DialogRequest => {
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
    const requests = items.map(requestFor); // all built before any is shown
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
      heading: need(['consent.heading'], { peer: r.peerName }),
      paragraphs: [
        need(['consent.body'], { peer: r.peerName }),
        need(['consent.origin'], { origin: r.peerOrigin }),
      ],
      quote: r.requestText, // the full text, never cut
      declineLabel: need(['consent.decline']),
      acceptLabel: need(['consent.accept']),
    };
    return (await target.present(request)) === 'accept';
  };
}
