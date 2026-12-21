// Request body reading and validation. Only the shape is checked: message and tool content is
// never inspected, copied or logged (R6).
import type { AliasEntry } from './types';

const ROLES = new Set(['system', 'user', 'assistant', 'tool']);
const TOOL_CHOICES = new Set(['auto', 'none', 'required']);

// null = over the limit. Content-Length is checked first (cheap), the real size after reading.
export async function readBody(req: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(req.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  const buf = await req.arrayBuffer();
  return buf.byteLength > maxBytes ? null : new TextDecoder().decode(buf);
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
  if (!Array.isArray(messages) || messages.length === 0 || !messages.every((m) => isObj(m) && ROLES.has(String(m['role'])))) {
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
