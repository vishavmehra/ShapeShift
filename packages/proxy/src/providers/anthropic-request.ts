// OpenAI chat request -> Anthropic Messages request (D-101). Pure function, no I/O.
// Shapes: claude-api reference curl/examples.md (request, tool_use, tool_result) and shared/tool-use-concepts.md
// (tool definition, tool_choice, "send all results back in a single user message").
import { ANTHROPIC } from '../config';
import type { UpstreamReq } from '../types';

type Obj = Record<string, unknown>;
type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Obj }
  | { type: 'tool_result'; tool_use_id: string; content?: string };
interface Msg {
  role: 'user' | 'assistant';
  content: Block[];
}

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
// Plain text of an OpenAI content value: a string, or the text parts of a parts array (other parts are dropped).
const text = (c: unknown): string =>
  typeof c === 'string'
    ? c
    : Array.isArray(c)
      ? c.map((p) => (isObj(p) && p['type'] === 'text' && typeof p['text'] === 'string' ? p['text'] : '')).filter(Boolean).join('\n')
      : '';
// Anthropic accepts [A-Za-z0-9_-] in tool ids; a replayed id from another provider may hold other characters.
const cleanId = (raw: unknown): string | null => (typeof raw === 'string' && raw !== '' ? raw.replace(/[^A-Za-z0-9_-]/g, '_') : null);
const parseArgs = (raw: unknown): Obj => {
  try {
    const v: unknown = JSON.parse(typeof raw === 'string' && raw !== '' ? raw : '{}');
    return isObj(v) ? v : {};
  } catch {
    return {};
  }
};

function toolDef(t: unknown): Obj | null {
  const f = isObj(t) && isObj(t['function']) ? t['function'] : null;
  if (!f || typeof f['name'] !== 'string') return null;
  const p = f['parameters'];
  const schema = isObj(p) ? (p['type'] === 'object' ? p : { type: 'object', ...p }) : { type: 'object', properties: {} };
  return { name: f['name'], ...(typeof f['description'] === 'string' ? { description: f['description'] } : {}), input_schema: schema };
}

export function toMessagesBody(req: UpstreamReq): Obj {
  const system: string[] = [];
  const out: Msg[] = [];
  const pending: string[] = []; // ids of the latest assistant turn, for tool results that carry no id
  let n = 0;
  // Results of one turn (and a user message that follows them) share ONE user message.
  const pushUser = (blocks: Block[]) => {
    const last = out.at(-1);
    if (last?.role === 'user') last.content.push(...blocks);
    else out.push({ role: 'user', content: blocks });
  };

  for (const m of req.messages) {
    if (!isObj(m)) continue;
    const role = m['role'];
    const t = text(m['content']);
    if (role === 'system' || role === 'developer') {
      if (t) system.push(t);
    } else if (role === 'user') {
      if (t) pushUser([{ type: 'text', text: t }]);
    } else if (role === 'assistant') {
      const blocks: Block[] = t ? [{ type: 'text', text: t }] : [];
      pending.length = 0;
      for (const c of Array.isArray(m['tool_calls']) ? m['tool_calls'] : []) {
        const fn = isObj(c) && isObj(c['function']) ? c['function'] : null;
        if (!isObj(c) || !fn || typeof fn['name'] !== 'string') continue;
        const id = cleanId(c['id']) ?? `call_${++n}`;
        pending.push(id);
        blocks.push({ type: 'tool_use', id, name: fn['name'], input: parseArgs(fn['arguments']) });
      }
      if (blocks.length > 0) out.push({ role: 'assistant', content: blocks });
    } else if (role === 'tool') {
      const given = cleanId(m['tool_call_id']);
      if (given && pending.includes(given)) pending.splice(pending.indexOf(given), 1);
      const id = given ?? pending.shift();
      if (id) pushUser([{ type: 'tool_result', tool_use_id: id, ...(t ? { content: t } : {}) }]);
    }
  }

  const tools = (req.tools ?? []).map(toolDef).filter((d): d is Obj => d !== null);
  return {
    model: req.model,
    // Always-on thinking spends max_tokens before the answer, so the alias cap is raised to the floor (config.ts).
    max_tokens: Math.max(req.maxTokens, ANTHROPIC.minMaxTokens),
    stream: true,
    ...(system.length > 0 ? { system: system.join('\n\n') } : {}),
    messages: out,
    ...(tools.length > 0 ? { tools, ...(req.toolChoice ? { tool_choice: { type: req.toolChoice === 'none' ? 'none' : 'auto' } } : {}) } : {}),
    // No temperature, top_p or top_k (Sonnet 5.5 rejects non-default sampling), no thinking field (omitted = adaptive thinking), never a forced tool_choice.
    output_config: { effort: ANTHROPIC.effort },
    fallbacks: 'default',
  };
}
