/**
 * A scripted model for a network of more than one agent (spec §6.3). The runtime sends each agent's turn to
 * the same /llm/v1/chat/completions, and tells them apart only by the tools it offers: the front agent is
 * offered the internal agent (`rates_desk`) and the inner agent is offered the site's read actions. So each
 * script says which tool name it is for (`offers`), and answers by the tool results already in that request.
 * No model, proxy or key is used. (tests/support/assistant.ts stubModel is the one-agent version.)
 */
import type { Page } from '@playwright/test';
import { MODEL_PATH, sse } from './assistant';

export interface AgentScript {
  /** A tool name only this agent is offered. */
  offers: string;
  /** The tools it calls, one per turn, in order; then it answers with `reply`. `name` is the full tool name. */
  calls: { name: string; args: object }[];
  reply: string;
}
export interface AgentStub {
  /** How often each agent (by `offers`) was asked. */
  asked: () => Record<string, number>;
  /** The tool results each agent got back, parsed, in order. */
  results: () => Record<string, Record<string, unknown>[]>;
  /** Requests that matched no script (a finding: an agent the test did not expect). */
  unmatched: () => number;
  /** The tool names those requests were offered, to say which agent it was. */
  unmatchedOffers: () => string[][];
}

/** A tool message is JSON for a site action and plain text for an agent's answer. */
function parsed(content: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(content);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : { text: String(value) };
  } catch {
    return { text: content };
  }
}

interface Turn {
  messages: { role: string; content: string }[];
  tools?: { function: { name: string } }[];
}

/** `where` is the model's address: our /llm/v1 by default, or a provider's chat path when a visitor key is active. */
export async function stubAgents(page: Page, scripts: AgentScript[], where: Parameters<Page['route']>[0] = `**${MODEL_PATH}`): Promise<AgentStub> {
  const asked: Record<string, number> = {};
  const results: Record<string, Record<string, unknown>[]> = {};
  let unmatched = 0;
  const strays: string[][] = [];
  await page.route(where, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback(); // a preflight or a model list is not a turn
    const turn = JSON.parse(route.request().postData() ?? '{}') as Turn;
    const offered = (turn.tools ?? []).map((t) => t.function.name);
    const script = scripts.find((s) => offered.includes(s.offers));
    if (!script) {
      unmatched += 1;
      strays.push(offered);
      return route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: sse({ content: 'No script for this agent.' }, 'stop') });
    }
    const done = turn.messages.filter((m) => m.role === 'tool');
    asked[script.offers] = (asked[script.offers] ?? 0) + 1;
    results[script.offers] = done.map((m) => parsed(m.content));
    const next = script.calls[done.length];
    const delta = next
      ? { tool_calls: [{ index: 0, id: `call-${script.offers}-${done.length + 1}`, type: 'function', function: { name: next.name, arguments: JSON.stringify(next.args) } }] }
      : { content: script.reply };
    return route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: sse(delta, next ? 'tool_calls' : 'stop') });
  });
  return { asked: () => asked, results: () => results, unmatched: () => unmatched, unmatchedOffers: () => strays };
}
