// The real ss-writer client: one request per batch to the first provider that has a key and answers
// (NEW-18: Nebius first, Anthropic claude-sonnet-5-5 as the fallback). Keys come from the environment only (env.template.md 4)
// and are never printed, logged or put in an error. A reply body is never put in a message either: it may echo the request.
// Failover happens only before a reply is used: a provider that answers non-2xx or fails to connect hands over to the next.
import { ANTHROPIC_CALL, PROVIDERS, WRITER } from './copy-config';
import { CliError } from './errors';
import { COPY_MSG } from './messages-copy';
import type { WriterClient } from './copy-writer';

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** The env names that would unlock a provider, for the "no key" message. Names only. */
export const keyNames = (): string => PROVIDERS.map((p) => p.keyEnv).join(' or ');

/** The reply text of an OpenAI-shaped completion, or undefined when it is not shaped like one. */
function chatText(body: unknown): string | undefined {
  const choice = (body as { choices?: unknown } | null)?.choices;
  const first = Array.isArray(choice) ? (choice[0] as { message?: { content?: unknown } } | undefined) : undefined;
  const content = first?.message?.content;
  return typeof content === 'string' ? content : undefined;
}

/** The text blocks of a Messages reply, joined; thinking and other blocks are not reply text. Undefined when there is none. */
function messagesText(body: unknown): string | undefined {
  const blocks = (body as { content?: unknown } | null)?.content;
  if (!Array.isArray(blocks)) return undefined;
  const texts = blocks.flatMap((b: unknown) => {
    const block = b as { type?: unknown; text?: unknown } | null;
    return block?.type === 'text' && typeof block.text === 'string' ? [block.text] : [];
  });
  return texts.length === 0 ? undefined : texts.join('');
}

type Provider = (typeof PROVIDERS)[number];
type Prompt = { readonly system: string; readonly user: string };

/** What one provider is sent: the key only ever goes in the header, never the body. */
function requestFor(p: Provider & { readonly key: string }, { system, user }: Prompt): { headers: Record<string, string>; body: string } {
  const json = { 'Content-Type': 'application/json' };
  if (p.shape === 'messages') {
    return {
      headers: { ...json, 'x-api-key': p.key, 'anthropic-version': ANTHROPIC_CALL.version },
      body: JSON.stringify({ model: p.model, max_tokens: Math.max(WRITER.maxTokens, ANTHROPIC_CALL.minMaxTokens), system, messages: [{ role: 'user', content: user }], output_config: { effort: ANTHROPIC_CALL.effort } }),
    };
  }
  return {
    headers: { ...json, Authorization: `Bearer ${p.key}` },
    body: JSON.stringify({ model: p.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: WRITER.maxTokens, temperature: WRITER.temperature }),
  };
}

export function httpClient(env: Readonly<Record<string, string | undefined>>, doFetch: FetchFn = fetch): WriterClient {
  const available = PROVIDERS.flatMap((p) => {
    const key = env[p.keyEnv];
    return key === undefined || key === '' ? [] : [{ ...p, key }];
  });
  if (available.length === 0) throw new CliError(COPY_MSG.noKey(keyNames()));
  return {
    async complete({ system, user }) {
      let last: string = COPY_MSG.allFailed;
      for (const p of available) {
        try {
          // VERIFY IN PROVIDER: Nebius takes the OpenAI-compatible body (model, messages, max_tokens, temperature) and answers
          // `choices[0].message.content`; Anthropic takes the Messages body (copy-config.ts ANTHROPIC_CALL) and answers `content[].text`.
          const sent = requestFor(p, { system, user });
          const res = await doFetch(p.url, {
            method: 'POST',
            headers: sent.headers,
            body: sent.body,
            // A redirect would re-send the key header to wherever it points.
            redirect: 'error',
            signal: AbortSignal.timeout(WRITER.timeoutMs),
          });
          if (!res.ok) {
            last = COPY_MSG.providerFailed(p.id, res.status);
            continue;
          }
          const body: unknown = await res.json();
          const text = p.shape === 'messages' ? messagesText(body) : chatText(body);
          if (text !== undefined) return text;
          last = COPY_MSG.providerFailed(p.id, COPY_MSG.badReply);
        } catch {
          last = COPY_MSG.providerFailed(p.id, 'no connection');
        }
      }
      throw new CliError(last);
    },
  };
}
