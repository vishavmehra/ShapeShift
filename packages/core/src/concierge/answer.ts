// One Concierge answer, from runtime stream events to the things the log may show. PURE: no DOM, no timer.
//   agent.output.delta (visibility user)  -> sentences -> vetSentence -> `sentence` or `failed`
//   a "SUGGEST: <id>" line                -> `suggest`, only when <id> is in the allowlist
//   tool.completed of a website tool      -> its result preview joins the evidence (a sub-agent's or a peer's reply never does)
// Model text is never returned except as the SafeText `vetSentence` made (prompts §3.4; invariant I4).
import type { Glossary, SafeText } from '../types';
import type { RuntimeStreamEvent } from '../ports/runtime-engine';
import { buildEvidence } from './evidence';
import { createSplitter, type Part } from './sentences';
import { vetSentence, type SentenceFault } from './vet';

export type Piece =
  | { readonly kind: 'sentence'; readonly text: SafeText }
  /** A sentence was not shown; the log says so with the `conv.sentenceFailed` copy. `fault` is for tests and counts, never shown. */
  | { readonly kind: 'failed'; readonly fault: SentenceFault }
  | { readonly kind: 'suggest'; readonly id: string };

export interface AnswerDeps {
  readonly glossary: Glossary;
  readonly locale: string;
  /** Site data and full tool results the shell holds; read afresh for every sentence. */
  readonly evidence: () => readonly unknown[];
  readonly currency?: string | undefined;
  readonly maxEvidenceNodes: number;
  /** Step ids a SUGGEST line may name (the flow graph's `suggestable`). */
  readonly allowed: () => readonly string[];
}

export interface Answer {
  push(event: RuntimeStreamEvent): Piece[];
  /** The turn ended with `result`. If no text streamed, the result's own text is used. */
  finish(result: unknown): Piece[];
  /** The model's provider said it is busy (HTTP 429), as opposed to down. Never the error text itself. */
  readonly busy: boolean;
  /** Any root-agent text arrived. */
  readonly spoke: boolean;
}

// VERIFY IN RUNTIME: `delta` on agent.output.delta, `resultPreview` and `tool.kind` on tool.completed and `error` on
// turn.failed / agent.failed (execution-stream.js:127-163, source-read at pin 59efd72; RuntimeStreamEvent declares only
// type, visibility and result), and that a provider 429 reaches `error` as "(HTTP 429)" (provider-http-error.js:52).
// tests/e2e/concierge.spec.ts runs these against the real runtime. It found that a publisher-funded router's text/plain
// refusal reaches `error` as its own text, without "HTTP 429" (llm.js:138-141): see PROXY_BUSY_TEXT.
const field = (event: RuntimeStreamEvent, name: string): unknown => (event as unknown as Readonly<Record<string, unknown>>)[name];
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
/**
 * The runtime's name for the kind of tool that finished (runner.js toolKind). Only a website tool, one of this site's
 * own actions, returns the site's data. A sub-agent ("agent"), a linked or remote network is a model's or a peer's
 * words: a number it gives is a claim to check, never evidence for itself.
 */
const SITE_TOOL_KIND = 'website';
/**
 * The proxy's 429 body (api-contracts.md §8.1, packages/proxy/src/copy.ts COPY.busy). The runtime shows a
 * publisher-funded router's text/plain refusal as it is, so this is the whole error. Matched, never shown (the log says
 * `conv.busy`). A direct provider (a visitor's own key) says "HTTP 429" instead. A changed proxy text only downgrades the
 * notice to "unavailable".
 */
const PROXY_BUSY_TEXT = 'Questions are busy';
const isBusy = (error: string): boolean => /\bHTTP 429\b/u.test(error) || error.includes(PROXY_BUSY_TEXT);
const toolKind = (event: RuntimeStreamEvent): string => text((field(event, 'tool') as { readonly kind?: unknown } | null | undefined)?.kind);

/**
 * A tool result preview as evidence. It is JSON the runtime cut at 240 characters, so it parses only when short;
 * when it does not, the text itself still gives its numbers and dates, and each quoted piece stands as a value
 * (so an id such as "garden" or "T.freeCancel48" still names the room or the term the tool talked about).
 */
function previewSources(preview: string): unknown[] {
  try {
    return [JSON.parse(preview) as unknown];
  } catch {
    return [preview, ...(preview.match(/"[^"\\]{1,200}"/gu) ?? []).map((quoted) => quoted.slice(1, -1))];
  }
}

export function createAnswer(deps: AnswerDeps): Answer {
  const splitter = createSplitter(deps.locale);
  const previews: unknown[] = [];
  let suggested = false;
  let busy = false;
  let heard = false; // any text streamed, even if no sentence is finished yet
  let spoke = false; // a sentence was finished (shown or not)

  function judge(parts: readonly Part[]): Piece[] {
    return parts.flatMap((part): Piece[] => {
      if (part.kind === 'suggest') {
        if (suggested || !deps.allowed().includes(part.id)) return []; // not in the allowlist: dropped, as the prompt contract says
        suggested = true;
        return [{ kind: 'suggest', id: part.id }];
      }
      spoke = true;
      const evidence = buildEvidence([...deps.evidence(), ...previews], deps.glossary, {
        maxNodes: deps.maxEvidenceNodes,
        ...(deps.currency === undefined ? {} : { currency: deps.currency }),
      });
      const vetted = vetSentence(part.text, { glossary: deps.glossary, locale: deps.locale, evidence });
      return [vetted.ok ? { kind: 'sentence', text: vetted.text } : { kind: 'failed', fault: vetted.fault }];
    });
  }

  return {
    push(event) {
      if (event.type === 'tool.completed') {
        if (toolKind(event) === SITE_TOOL_KIND) previews.push(...previewSources(text(field(event, 'resultPreview'))));
        return judge(splitter.flush()); // text before a tool call is a finished thought
      }
      if (event.type === 'turn.failed' || event.type === 'agent.failed') busy ||= isBusy(text(field(event, 'error')));
      if (event.type !== 'agent.output.delta' || event.visibility !== 'user') return [];
      const delta = text(field(event, 'delta'));
      heard ||= delta !== '';
      return judge(splitter.feed(delta));
    },
    finish(result) {
      const fallback = heard ? '' : text((result as { readonly text?: unknown } | null)?.text);
      return judge([...splitter.feed(fallback), ...splitter.flush()]);
    },
    get busy() {
      return busy;
    },
    get spoke() {
      return spoke;
    },
  };
}
