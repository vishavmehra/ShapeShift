// One case, end to end: the visitor's words go to the front agent's model call through the proxy, tool calls are
// answered by the simulation (or by a nested agent, which is its own model loop), until the model answers in text.
// Mirrors runtime/runner.js runAgentManual: system prompt = the agent's instructions, the user text, tool results
// as role "tool" messages, a step limit. Everything sent is recorded for the request-side checks.
//
// Depth: "full" runs the loop to an answer. "first" stops after the front agent's first model call. The proxy mock
// asks for every tool once, so against the mock a full loop is a long script and the local proxy limits calls a
// minute: the mock default is "first" (it still proves the request path), and the in-process test uses "full".
import { ProxyError } from './proxy-client.mjs';

const RENDER_CRUSE = {
  type: 'function',
  function: {
    name: 'render_cruse',
    description: 'Show the visitor a choice, a form, a table or a chart instead of plain text.',
    parameters: { type: 'object', properties: { presentation: { type: 'object' } }, required: ['presentation'] },
  },
};
// runner.js dispatchToolCall, kind "presentation".
const CRUSE_REPLY = JSON.stringify({ status: 'accepted', message: 'Widgets are attached to your response. Finish with a brief introduction. This has not placed an order.' });

/** runner.js argsToText: how a nested agent receives its call. */
export const argsToText = (args) => {
  if (args == null) return '';
  if (typeof args === 'string') return args;
  if (args.request) return String(args.request);
  if (args.input) return String(args.input);
  return JSON.stringify(args);
};

const parseArgs = (raw) => {
  try {
    const value = raw ? JSON.parse(raw) : {};
    return value !== null && typeof value === 'object' ? value : { request: String(raw) };
  } catch {
    return { request: raw }; // runner.js: arguments that are not JSON become the request
  }
};

/**
 * @param {object} p
 * @param {object} p.set        the set file (alias, frontAgent)
 * @param {string} p.ask        the visitor's words
 * @param {{ agents: Record<string, object>, maxSteps: number }} p.network
 * @param {object} p.sim        has(name), schema(name), run(name, args)
 * @param {{ chat(json: string): Promise<object> }} p.client
 * @param {'full'|'first'} p.depth
 * @param {number} p.maxModelCalls  a hard stop for one case
 */
export async function runCase({ set, ask, network, sim, client, depth, maxModelCalls }) {
  const t = { final: '', toolCalls: [], requests: [], modelCalls: 0, route: null, incomplete: null, error: null };

  async function agent(name, userText, front) {
    const spec = network.agents[name];
    const messages = [{ role: 'system', content: spec.instructions }, { role: 'user', content: userText }];
    const tools = spec.tools.filter((n) => network.agents[n] || sim.has(n)).map((n) => (network.agents[n]
      ? { type: 'function', function: { name: n, ...network.agents[n].tool } }
      : sim.schema(n)));
    if (front) tools.push(RENDER_CRUSE);
    for (let step = 0; step < network.maxSteps; step += 1) {
      if (t.modelCalls >= maxModelCalls) {
        t.incomplete = `stopped at ${maxModelCalls} model calls`;
        return '';
      }
      const json = JSON.stringify({ model: set.alias, messages, stream: true, ...(tools.length ? { tools, tool_choice: 'auto' } : {}) });
      t.requests.push(json);
      const res = await client.chat(json);
      t.modelCalls += 1;
      t.route = res.route;
      if (res.toolCalls.length === 0) return res.content;
      if (depth === 'first' && front) {
        t.incomplete = 'first turn only';
        t.firstTurnCalls = res.toolCalls.map((c) => c.name);
        return res.content;
      }
      const calls = res.toolCalls.map((c, i) => ({ id: c.id ?? `call_${step}_${i}`, name: c.name, raw: c.arguments, args: parseArgs(c.arguments) }));
      messages.push({
        role: 'assistant',
        content: res.content || null,
        tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.raw } })),
      });
      for (const c of calls) {
        let content;
        let leaf = false;
        if (network.agents[c.name]) content = await agent(c.name, argsToText(c.args), false);
        else if (c.name === 'render_cruse' && front) content = CRUSE_REPLY;
        else if (sim.has(c.name)) {
          content = await sim.run(c.name, c.args);
          leaf = true;
        } else content = `Error: unknown tool '${c.name}'`;
        t.toolCalls.push({ agent: name, name: c.name, args: c.args, result: content, leaf });
        messages.push({ role: 'tool', tool_call_id: c.id, name: c.name, content });
        if (t.incomplete && !front) return '';
      }
      if (t.incomplete) return '';
    }
    t.incomplete = `${name} used all ${network.maxSteps} steps on tool calls`;
    return '';
  }

  try {
    t.final = await agent(set.frontAgent, ask, true);
  } catch (error) {
    t.error = error instanceof ProxyError ? error.message : `${error?.name ?? 'Error'}: ${error?.message ?? error}`;
  }
  return t;
}
