// A name that did not come from the site's own glossary (a peer's name, an origin, a room name
// from data) is shown only after this. PURE. D-78: no control or format characters (they can hide
// or reorder text), a length cap by code points, and for a URL only its host.
import { PEER_NAME_MAX_CHARS } from '../config/thresholds';

const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;
const URL_LIKE = /[a-z][a-z0-9+.-]*:\/\/\S*/giu;

/** Each URL inside the text becomes its host: never a path, query, fragment or credentials. */
function hostOf(found: string): string {
  try {
    return new URL(found).host;
  } catch {
    return '';
  }
}

export function sanitiseName(raw: string): string {
  const text = raw.replace(INVISIBLE, '').replace(URL_LIKE, hostOf).trim();
  return [...text].slice(0, PEER_NAME_MAX_CHARS).join('');
}
