// What may leave this page in a request to a listed site (CLAUDE.md 11: only a preset label, and only visibly).
// ponytail: B-015 (vetRequest in packages/core) is not built, so this is a coarse site-level check. It catches
// the obvious (an email address, a phone number, a booking code, a forged label, a request longer than the card
// shows). It cannot find a name typed in words; the front agent's instructions say not to send one.
const DATE = /\b\d{4}-\d{2}-\d{2}\b/g; // an ISO date is not a personal number
const EMAIL = /\S@\S/;
// Six or more digits, with single spaces, dots or hyphens between them: a phone number or a long reference.
// Six keeps "100000 rupees" out and a 10-digit mobile number in.
const DIGITS = /\d(?:[ .-]?\d){5,}/;
const CODE = /\b[A-Z]{2,5}-[A-Z0-9]{3,}\b/; // a booking code such as HT-4F7K2
const BRACKETS = /[[\]]/;

const refuse = (code, params) => ({ ok: false, code, ...(params ? { params } : {}) });

/** The checks that apply to the words themselves, whether or not a label is in front of them. */
function vetWords(words) {
  if (BRACKETS.test(words)) return refuse("brackets");
  const bare = words.replace(DATE, "");
  if (EMAIL.test(bare) || DIGITS.test(bare) || CODE.test(bare)) return refuse("personal");
  return { ok: true };
}

/**
 * Turn the model's task into the request that is sent: the visitor's label, then the task.
 * @param task  plain words from the model
 * @param ctx   { tag: prefs.tag(), maxChars: settings.maxRequestChars }
 */
export function prepareRequest(task, { tag, maxChars }) {
  const words = String(task).trim().replace(/\s+/g, " ");
  if (!words) return refuse("empty");
  const room = maxChars - tag.length;
  if (words.length > room) return refuse("length", { N1: words.length, N2: room });
  const verdict = vetWords(words);
  return verdict.ok ? { ok: true, request: `${tag}${words}` } : verdict;
}

/**
 * Whether a peer's host (the runtime's `peerOrigin`) is one of the listed sites. B-114: the runtime shows its card first and
 * refuses an unlisted origin only after "Allow", so the Steward asks this before the card.
 * @param peers  data/peers.json "peers": [{ origin: "https://host" }, ...]
 */
export function isListed(peerOrigin, peers) {
  return peers.some((peer) => new URL(peer.origin).host === peerOrigin);
}

/**
 * Whether a peer's host is this Steward itself (`self` in data/peers.json; a local run swaps it for its own port). A call to it is a
 * call back into the request that is running: not a stranger to refuse, but a cycle the runtime skips before anything is sent.
 */
export function isSelf(peerOrigin, self) {
  return new URL(self).host === peerOrigin;
}

/**
 * Check a request at the moment the visitor is asked to allow it, whoever wrote it. It must be exactly what
 * prepareRequest would give: the current label first, then plain words, short enough to read on the card.
 */
export function vetOutgoing(requestText, { tag, maxChars }) {
  const text = String(requestText);
  if (text.length > maxChars) return refuse("length", { N1: text.length, N2: maxChars });
  if (tag && !text.startsWith(tag)) return refuse("tag");
  return vetWords(text.slice(tag.length));
}
