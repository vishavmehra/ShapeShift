// Request body reading and validation. Only the shape is checked: message and tool content is
// never inspected, copied or logged (R6).
import type { AliasEntry } from './types';

const ROLES = new Set(['system', 'user', 'assistant', 'tool']);
const TOOL_CHOICES = new Set(['auto', 'none', 'required']);

// null = over the limit. Content-Length is a cheap early refusal; the real cap is a running byte count
// while the body streams in, and the upload is cancelled the moment it passes the cap, so a chunked body
// with no Content-Length is never buffered past maxBytes (review 13, S2-2).
export async function readBody(req: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(req.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    total += r.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(r.value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return new TextDecoder().decode(all);
}

export type Parsed =
  | {
      ok: true;
      alias: string;
      entry: AliasEntry;
      messages: unknown[];
      tools?: unknown[];
      toolChoice?: string;
    }
  | { ok: false; reason: 'json' | 'alias' | 'messages' | 'tools' | 'stream' };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

// The runtime always sends { model, messages, stream: true, tools?, tool_choice?: "auto" } (runtime/llm.js:90-98).
// Everything else a client sends (max_tokens, temperature, response_format, ...) is dropped: alias params win.
export function parseChatBody(raw: string, aliases: ReadonlyMap<string, AliasEntry>): Parsed {
  let b: unknown;
  try {
    b = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'json' };
  }
  if (!isObj(b)) return { ok: false, reason: 'json' };
  const alias = typeof b['model'] === 'string' ? b['model'] : '';
  const entry = aliases.get(alias); // Map lookup: no prototype keys, no raw model names
  if (!entry) return { ok: false, reason: 'alias' };
  const messages = b['messages'];
  if (!Array.isArray(messages) || messages.length === 0 || !messages.every((m) => isObj(m) && typeof m['role'] === 'string' && ROLES.has(m['role']))) {
    return { ok: false, reason: 'messages' };
  }
  if (b['stream'] !== true) return { ok: false, reason: 'stream' }; // P0: SSE only
  const out: Parsed = { ok: true, alias, entry, messages };
  if (b['tools'] !== undefined) {
    if (!Array.isArray(b['tools']) || !b['tools'].every(isObj)) return { ok: false, reason: 'tools' };
    out.tools = b['tools'];
  }
  if (typeof b['tool_choice'] === 'string' && TOOL_CHOICES.has(b['tool_choice'])) out.toolChoice = b['tool_choice'];
  return out;
}
