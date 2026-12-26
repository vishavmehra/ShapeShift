// The `?ss_session=Pn` test-session banner (docs/user-testing.md §3.1, §7P; T-356): a visible line telling a
// participant that nothing here is really booked. It adds that line and nothing else: no id is shown, kept, sent or
// logged (no tracking), and nothing reads storage or the network. Like `?ss_fault=`, it is off unless the build
// allows it (the generated flag SS_ALLOW_FAULTS: a local or preview build). Why: on a production page the same link
// would tell a real visitor that nothing is really booked while a real booking is made (R3, security.md AC-06).
// The shell hands in the search string, the flag and the resolved copy (`debug.session.banner`); this file reads no URL.

export const SESSION_PARAM = 'ss_session';
/** A participant label: "P" and a number (`P3`). Anything else, and a repeated parameter, shows no banner (fail closed). */
const PARTICIPANT = /^P[0-9]+$/;

/** True for a link that asks for the banner, in a build that allows it. */
export function isTestSession(search: string, allowed: boolean): boolean {
  if (!allowed) return false;
  const all = new URLSearchParams(search).getAll(SESSION_PARAM);
  return all.length === 1 && PARTICIPANT.test(all[0] ?? '');
}

/** The element the banner is, so a second call finds it instead of adding another. */
export const BANNER_ATTR = 'data-ss-session-banner';

/**
 * Put the banner first in the page when the link asks for it. Returns it, or null when it is not asked for.
 * A named region holding one paragraph: not a live region (a screen has at most two), not sticky, not a dialog, and
 * painted with the system colours so it follows every theme and forced colours. Built with createElement and
 * textContent only (R4).
 */
export function installSessionBanner(doc: Document, search: string, allowed: boolean, text: string): HTMLElement | null {
  if (!isTestSession(search, allowed)) return null;
  const present = doc.querySelector<HTMLElement>(`[${BANNER_ATTR}]`);
  if (present !== null) return present;
  const banner = doc.createElement('div');
  banner.setAttribute(BANNER_ATTR, '');
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-label', text);
  const line = doc.createElement('p');
  line.textContent = text;
  line.style.setProperty('margin', '0');
  banner.style.setProperty('padding', '0.5em 1em');
  banner.style.setProperty('border', '2px solid CanvasText');
  banner.style.setProperty('background', 'Canvas');
  banner.style.setProperty('color', 'CanvasText');
  banner.append(line);
  doc.body.prepend(banner);
  return banner;
}
