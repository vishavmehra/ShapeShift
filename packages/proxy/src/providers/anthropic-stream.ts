// Anthropic Messages SSE events -> OpenAI chat.completion.chunk frames (D-101). Pure state machines, no I/O.
// Event shapes: claude-api reference curl/examples.md (Streaming) and shared/error-codes.md (errors in a stream).
// The visitor-facing stream carries only text and tool calls: thinking, signatures, fallback blocks and any unknown
// block type are dropped, and provider error text is never copied anywhere.
import { PROPOSED } from '../config';

type Ev = Record<string, unknown>;
const isObj = (v: unknown): v is Ev => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// "data:" lines of an SSE stream as parsed JSON objects. The event name is not needed: every payload has a `type`.
export class SseJson {
  private buf = '';
  private dec = new TextDecoder();
  push(chunk: Uint8Array | null): Ev[] {
    this.buf += chunk ? this.dec.decode(chunk, { stream: true }) : this.dec.decode();
    const out: Ev[] = [];
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).replace(/\r$/, '');
      this.buf = this.buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      try {
        const v: unknown = JSON.parse(line.slice(5));
        if (isObj(v)) out.push(v);
      } catch {
        /* a malformed line is skipped, like the runtime does */
      }
    }
    if (this.buf.length > PROPOSED.tapLineMax) throw new Error('sse line too long'); // a provider cannot make us buffer without bound
    return out;
  }
}

export type End = 'done' | { failed: number };
export interface Step {
  frames: string[];
  end?: End;
}

// Status the handler acts on (stream.ts openFirstByte): 5xx/429/401/403 are provider faults, 400/422 only fail over.
const ERROR_STATUS: Record<string, number> = {
  overloaded_error: 529, rate_limit_error: 429, authentication_error: 401, permission_error: 403, invalid_request_error: 400,
};
const FINISH: Record<string, string> = { end_turn: 'stop', stop_sequence: 'stop', tool_use: 'tool_calls', max_tokens: 'length', model_context_window_exceeded: 'length' };
const REQUEST_SHAPED = 422; // refusal, or an answer that thinking used up: fail over without counting a provider fault
const BAD_STREAM = 502;

export class Translator {
  emitted = false; // true once any frame has been returned: from then on a failure can no longer be a clean failover
  private kinds = new Map<number, { kind: 'text' } | { kind: 'tool'; n: number } | { kind: 'skip' }>();
  private tools = 0;
  private id = 'chatcmpl-anthropic';
  private model = '';
  private tokensIn = 0;
  private tokensOut = 0;
  private finished = false; // the final chunk went out
  private ended = false;

  private frame(delta: Ev, finish: string | null = null, usage?: Ev): string {
    const first = !this.emitted;
    this.emitted = true;
    const choice = { index: 0, delta: first ? { role: 'assistant', ...delta } : delta, finish_reason: finish };
    return `data: ${JSON.stringify({ id: this.id, object: 'chat.completion.chunk', created: 0, model: this.model, choices: [choice], ...(usage ? { usage } : {}) })}\n\n`;
  }

  private fail(status: number): Step {
    this.ended = true;
    return { frames: [], end: { failed: status } };
  }

  feed(e: Ev): Step {
    if (this.ended) return { frames: [] };
    switch (e['type']) {
      case 'message_start': {
        const m = isObj(e['message']) ? e['message'] : {};
        if (typeof m['id'] === 'string') this.id = m['id'];
        if (typeof m['model'] === 'string') this.model = m['model'];
        const u = isObj(m['usage']) ? m['usage'] : {};
        this.tokensIn = num(u['input_tokens']) + num(u['cache_creation_input_tokens']) + num(u['cache_read_input_tokens']);
        return { frames: [] };
      }
      case 'content_block_start': {
        const i = num(e['index']);
        const b = isObj(e['content_block']) ? e['content_block'] : {};
        if (b['type'] === 'text') this.kinds.set(i, { kind: 'text' });
        else if (b['type'] === 'tool_use' && typeof b['name'] === 'string') {
          const n = this.tools++;
          this.kinds.set(i, { kind: 'tool', n });
          return { frames: [this.frame({ tool_calls: [{ index: n, id: typeof b['id'] === 'string' ? b['id'] : `call_${n}`, type: 'function', function: { name: b['name'], arguments: '' } }] })] };
        } else this.kinds.set(i, { kind: 'skip' }); // thinking, redacted_thinking, fallback, anything new
        return { frames: [] };
      }
      case 'content_block_delta': {
        const k = this.kinds.get(num(e['index']));
        const d = isObj(e['delta']) ? e['delta'] : {};
        if (k?.kind === 'text' && d['type'] === 'text_delta' && typeof d['text'] === 'string' && d['text'] !== '') return { frames: [this.frame({ content: d['text'] })] };
        if (k?.kind === 'tool' && d['type'] === 'input_json_delta' && typeof d['partial_json'] === 'string' && d['partial_json'] !== '') {
          return { frames: [this.frame({ tool_calls: [{ index: k.n, function: { arguments: d['partial_json'] } }] })] };
        }
        return { frames: [] };
      }
      case 'message_delta': {
        const reason = isObj(e['delta']) && typeof e['delta']['stop_reason'] === 'string' ? e['delta']['stop_reason'] : '';
        const u = isObj(e['usage']) ? e['usage'] : {};
        if (num(u['output_tokens']) > 0) this.tokensOut = num(u['output_tokens']);
        if (num(u['input_tokens']) > 0) this.tokensIn = num(u['input_tokens']) + num(u['cache_creation_input_tokens']) + num(u['cache_read_input_tokens']);
        if (reason === 'refusal') return this.fail(REQUEST_SHAPED);
        if (!this.emitted) return this.fail(reason === 'max_tokens' ? REQUEST_SHAPED : BAD_STREAM); // no answer at all
        this.finished = true;
        const usage = { prompt_tokens: this.tokensIn, completion_tokens: this.tokensOut, total_tokens: this.tokensIn + this.tokensOut };
        return { frames: [this.frame({}, FINISH[reason] ?? 'stop', usage)] };
      }
      case 'message_stop':
        this.ended = true;
        return this.finished ? { frames: ['data: [DONE]\n\n'], end: 'done' } : this.fail(BAD_STREAM);
      case 'error': {
        const t = isObj(e['error']) && typeof e['error']['type'] === 'string' ? e['error']['type'] : '';
        return this.fail(ERROR_STATUS[t] ?? BAD_STREAM); // the message text is never read
      }
      default:
        return { frames: [] }; // ping and unknown events
    }
  }

  // The upstream body ended. A stream cut after the final chunk but before message_stop is still a complete answer.
  close(): Step {
    if (this.ended) return { frames: [] };
    this.ended = true;
    return this.finished ? { frames: ['data: [DONE]\n\n'], end: 'done' } : { frames: [], end: { failed: BAD_STREAM } };
  }
}
