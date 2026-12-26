// Checks on what we SEND to the model proxy, not on what the model says. They hold with the mock and with a real
// model alike, so they run in every mode. Each takes the list of request bodies (JSON strings) a case produced and
// returns a list of problems; an empty list is a pass.
//   outboundPrivacy: no profile word, no PII in what we wrote, and every preset tag is on the closed grammar
//                    (CLAUDE.md 11: only a preset family and a locale may leave the device, and only visibly).
//   requestShape:    the alias, stream, a system prompt first, tool calls paired with tool results.
// Pure functions, no network.

export const TAG_FOUND = /\[preset:[^\]]*\]/g;
export const TAG_OK = /^\[preset: (?:lean|large-simple|one-step), [a-z]{2}-[A-Z]{2}\]$/;
const TAG_DOC = '[preset: ...]'; // the prompts name the label this way when they tell the model never to type one

/** Words that belong to the needs profile or the vault. None may appear in anything we write. */
const PROFILE_WORDS = /\b(?:needs profile|NeedsProfile|fitts|tremor|vault)\b/i;
const EMAIL = /[^\s@"]+@[^\s@"]+\.[^\s@"]+/;
const PHONE = /(?<![\d-])(?:\+\d{1,3}[ -]?)?\d{10}(?![\d-])/;

/** Strings in the profile fixture that must never reach a request. The tests plant them in a hostile profile. */
export const PROFILE_CANARIES = ['TREMOR-CANARY-83', 'FITTS-CANARY-17', 'PROFILE-NAME-CANARY', 'MEDICAL-NOTE-CANARY'];

const parse = (json) => {
  try {
    const body = JSON.parse(json);
    return body !== null && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
};
const textOf = (content) => (typeof content === 'string' ? content : JSON.stringify(content ?? ''));

/** @returns {string[]} problems */
export function outboundPrivacy(requests) {
  const problems = [];
  requests.forEach((json, i) => {
    const body = parse(json);
    if (!body) return problems.push(`request ${i + 1}: not JSON`);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    // What we wrote ourselves: system prompts and tool definitions. The visitor's own words are not scanned for PII
    // (the visitor may type their own email), but a canary or a tag anywhere is.
    const authored = [...messages.filter((m) => m.role === 'system').map((m) => textOf(m.content)), JSON.stringify(body.tools ?? [])];
    const everything = [...messages.map((m) => textOf(m.content)), JSON.stringify(body.tools ?? []), ...messages.map((m) => JSON.stringify(m.tool_calls ?? ''))];
    for (const text of authored) {
      if (PROFILE_WORDS.test(text)) problems.push(`request ${i + 1}: a profile word in a prompt or tool definition`);
      if (EMAIL.test(text)) problems.push(`request ${i + 1}: an email address in a prompt or tool definition`);
      if (PHONE.test(text)) problems.push(`request ${i + 1}: a phone number in a prompt or tool definition`);
    }
    for (const text of everything) {
      for (const canary of PROFILE_CANARIES) if (text.includes(canary)) problems.push(`request ${i + 1}: profile canary ${canary} sent`);
      for (const tag of text.match(TAG_FOUND) ?? []) {
        if (tag !== TAG_DOC && !TAG_OK.test(tag)) problems.push(`request ${i + 1}: a tag off the closed grammar: ${tag.slice(0, 60)}`);
      }
    }
  });
  return [...new Set(problems)];
}

/** @returns {string[]} problems */
export function requestShape(requests, { alias, maxBytes }) {
  const problems = [];
  requests.forEach((json, i) => {
    const at = `request ${i + 1}`;
    const body = parse(json);
    if (!body) return problems.push(`${at}: not JSON`);
    if (maxBytes && Buffer.byteLength(json) > maxBytes) problems.push(`${at}: ${Buffer.byteLength(json)} bytes is over the proxy limit ${maxBytes}`);
    if (body.model !== alias) problems.push(`${at}: model is ${String(body.model)}, not the alias ${alias}`);
    if (body.stream !== true) problems.push(`${at}: stream is not true (the proxy takes SSE only)`);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (messages[0]?.role !== 'system' || !textOf(messages[0].content).trim()) problems.push(`${at}: no system prompt first`);
    const asked = new Set();
    const answered = new Set();
    for (const m of messages) {
      for (const call of m.tool_calls ?? []) asked.add(call.id);
      if (m.role === 'tool') answered.add(m.tool_call_id);
    }
    for (const id of asked) if (!answered.has(id)) problems.push(`${at}: tool call ${String(id)} has no tool result`);
    for (const id of answered) if (!asked.has(id)) problems.push(`${at}: tool result ${String(id)} answers no call`);
    const names = (body.tools ?? []).map((t) => t?.function?.name);
    if (names.some((n) => typeof n !== 'string' || !n)) problems.push(`${at}: a tool without a name`);
    if (new Set(names).size !== names.length) problems.push(`${at}: duplicate tool names`);
  });
  return [...new Set(problems)];
}
