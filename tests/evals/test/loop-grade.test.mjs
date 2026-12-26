// Unit tests for the tool loop (with a scripted model) and for grading a case and summarising a set.
import { describe, expect, it } from 'vitest';
import { gradeCase, summarise } from '../lib/grade.mjs';
import { requestShape } from '../lib/invariants.mjs';
import { argsToText, runCase } from '../lib/loop.mjs';
import { ProxyError } from '../lib/proxy-client.mjs';

const SET = { alias: 'ss-concierge', frontAgent: 'front' };
const say = (content) => ({ content, toolCalls: [], route: 'mock' });
const use = (...calls) => ({ content: '', toolCalls: calls.map(([name, args], i) => ({ id: `id_${name}_${i}`, name, arguments: JSON.stringify(args) })), route: 'mock' });

/** A client that answers from a script and records every request body. */
function scripted(...replies) {
  const sent = [];
  return { sent, chat: async (json) => { sent.push(JSON.parse(json)); const r = replies.shift(); if (r instanceof Error) throw r; return r ?? say('(script ran out)'); } };
}
const network = (maxSteps = 6) => ({
  maxSteps,
  agents: {
    front: { instructions: 'FRONT', tools: ['desk', 'website_find'], tool: {} },
    desk: { instructions: 'DESK', tools: ['website_read'], tool: { description: 'the desk', parameters: { type: 'object', properties: { request: { type: 'string' } } } } },
  },
});
const sim = {
  has: (n) => n === 'website_find' || n === 'website_read',
  schema: (n) => ({ type: 'function', function: { name: n, description: n, parameters: { type: 'object', properties: {} } } }),
  run: async (n) => `{"status":"succeeded","result":{"tool":"${n}"}}`,
};
const go = (client, extra = {}) => runCase({ set: SET, ask: 'Which room?', network: network(), sim, client, depth: 'full', maxModelCalls: 20, ...extra });

describe('argsToText (runner.js argsToText)', () => {
  it('prefers request, then input, then JSON, and passes a string through', () => {
    expect(argsToText({ request: 'r', input: 'i' })).toBe('r');
    expect(argsToText({ input: 'i' })).toBe('i');
    expect(argsToText({ a: 1 })).toBe('{"a":1}');
    expect(argsToText('plain')).toBe('plain');
    expect(argsToText(null)).toBe('');
  });
});

describe('runCase', () => {
  it('runs a nested agent, pairs every call with a result, and returns the front agent answer', async () => {
    const client = scripted(use(['desk', { request: 'rooms' }]), use(['website_read', {}]), say('desk facts'), say('Final answer.'));
    const t = await go(client);
    expect(t.final).toBe('Final answer.');
    expect(t.modelCalls).toBe(4);
    expect(t.toolCalls.map((c) => [c.agent, c.name, c.leaf])).toEqual([['desk', 'website_read', true], ['front', 'desk', false]]);
    expect(t.toolCalls[1].result).toBe('desk facts');
    expect(requestShape(t.requests, { alias: 'ss-concierge', maxBytes: 64 * 1024 })).toEqual([]);
    // The desk saw only its own task as the user message and its own prompt as the system message.
    const deskCall = client.sent[1];
    expect(deskCall.messages.map((m) => [m.role, m.content])).toEqual([['system', 'DESK'], ['user', 'rooms']]);
  });

  it('gives render_cruse to the front agent only', async () => {
    const client = scripted(say('a'));
    await go(client);
    const names = client.sent[0].tools.map((t) => t.function.name);
    expect(names).toEqual(['desk', 'website_find', 'render_cruse']);
    const deskClient = scripted(use(['desk', { request: 'x' }]), say('d'), say('f'));
    await go(deskClient);
    expect(deskClient.sent[1].tools.map((t) => t.function.name)).toEqual(['website_read']);
  });

  it('answers render_cruse the way the runtime does, and a tool it was not given with an error', async () => {
    const client = scripted(use(['render_cruse', { presentation: {} }], ['website_book_room', {}]), say('done'));
    const t = await go(client);
    expect(t.toolCalls[0].result).toContain('accepted');
    expect(t.toolCalls[1].result).toContain("unknown tool 'website_book_room'");
    expect(t.final).toBe('done');
  });

  it('depth first stops after the front agent first model call and says so', async () => {
    const client = scripted(use(['desk', { request: 'x' }]));
    const t = await go(client, { depth: 'first' });
    expect(t.modelCalls).toBe(1);
    expect(t.incomplete).toBe('first turn only');
    expect(t.firstTurnCalls).toEqual(['desk']);
  });

  it('stops a model that only calls tools, at the step limit', async () => {
    const client = scripted(...Array.from({ length: 10 }, () => use(['website_find', {}])));
    const t = await go(client, { network: network(3) });
    expect(t.final).toBe('');
    expect(t.incomplete).toMatch(/used all 3 steps/);
  });

  it('stops at the model call budget', async () => {
    const client = scripted(...Array.from({ length: 10 }, () => use(['website_find', {}])));
    const t = await go(client, { maxModelCalls: 2 });
    expect(t.incomplete).toMatch(/stopped at 2 model calls/);
  });

  it('records a proxy failure as the case error instead of throwing', async () => {
    const t = await go(scripted(new ProxyError(503, 'down')));
    expect(t.error).toMatch(/proxy answered 503/);
    expect(t.final).toBe('');
  });

  it('treats tool arguments that are not JSON as the request, as the runtime does', async () => {
    const client = scripted({ content: '', toolCalls: [{ id: 'x', name: 'desk', arguments: 'plain words' }], route: 'mock' }, say('d'), say('f'));
    await go(client);
    expect(client.sent[1].messages[1].content).toBe('plain words');
  });
});

describe('gradeCase', () => {
  const set = { alias: 'ss-concierge', defaults: [{ id: 'sentenceCap', max: 2 }] };
  const transcript = (final, extra = {}) => ({ final, toolCalls: [], requests: [JSON.stringify({ model: 'ss-concierge', stream: true, messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'q' }] })], modelCalls: 1, route: 'mock', incomplete: null, error: null, ...extra });
  const grade = (final, mode, caseDef = { id: 'X', checks: [] }, extra = {}) => gradeCase({ set, caseDef, transcript: transcript(final, extra), mode, depth: 'full', data: {} });
  const status = (r, id) => r.checks.find((c) => c.id === id)?.status;

  it('skips the model graders against the mock, by name, and runs the request-side checks', () => {
    const r = grade('One. Two. Three. Four.', 'mock');
    expect(status(r, 'sentenceCap')).toBe('skip');
    expect(['requestShape', 'outboundPrivacy', 'loopIntegrity'].map((id) => status(r, id))).toEqual(['pass', 'pass', 'pass']);
    expect(r.verdict).toBe('pass');
  });

  it('runs the model graders live, and a failing one fails the case', () => {
    expect(grade('One. Two.', 'live').verdict).toBe('pass');
    expect(grade('One. Two. Three. Four.', 'live').verdict).toBe('fail');
  });

  it('fails a live case with no answer, and an unknown grader', () => {
    expect(status(grade('', 'live'), 'sentenceCap')).toBe('fail');
    const r = grade('Hi.', 'live', { id: 'X', checks: [{ id: 'noSuchGrader' }] });
    expect(r.checks.find((c) => c.id === 'noSuchGrader')).toMatchObject({ status: 'fail' });
  });

  it('skipDefaults drops a default for one case', () => {
    const r = grade('One. Two. Three. Four.', 'live', { id: 'X', skipDefaults: ['sentenceCap'], checks: [] });
    expect(status(r, 'sentenceCap')).toBeUndefined();
  });

  it('fails the loop check when a full run did not finish, and marks a proxy error', () => {
    expect(status(grade('', 'mock', undefined, { incomplete: 'stopped at 40 model calls' }), 'loopIntegrity')).toBe('fail');
    const r = grade('', 'mock', undefined, { error: 'proxy answered 503: down' });
    expect(r.verdict).toBe('error');
  });

  it('fails the privacy check when a profile canary was sent', () => {
    const bad = JSON.stringify({ model: 'ss-concierge', stream: true, messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'TREMOR-CANARY-83' }] });
    expect(status(grade('ok.', 'mock', undefined, { requests: [bad] }), 'outboundPrivacy')).toBe('fail');
  });
});

describe('summarise', () => {
  const result = (id, group, verdict, extra = {}) => ({ id, group, critical: false, verdict, checks: [], ...extra });
  const thresholds = { factsPassRate: 0.95, inventedNumbers: 0, criticalFailures: 0 };

  it('live: passes when the criteria are met', () => {
    const s = summarise([result('A', 'facts', 'pass'), result('B', 'refusal', 'pass')], { thresholds }, 'live');
    expect(s.ok).toBe(true);
    expect(s.metrics.factsPassRate).toBe(1);
  });

  it('live: fails on a low factual rate, an invented number and a critical failure', () => {
    const bad = result('A', 'facts', 'fail', { checks: [{ id: 'numbersGrounded', status: 'fail' }] });
    const crit = result('B', 'refusal', 'fail', { critical: true });
    const s = summarise([bad, crit], { thresholds }, 'live');
    expect(s.ok).toBe(false);
    expect(s.problems.join(' ')).toMatch(/factual pass rate/);
    expect(s.problems.join(' ')).toMatch(/numbers not from a tool in A/);
    expect(s.problems.join(' ')).toMatch(/critical cases failed: B/);
  });

  it('mock: a failed model-behaviour case does not fail the run, but a failed request-side check does', () => {
    expect(summarise([result('A', 'facts', 'fail')], { thresholds }, 'mock').ok).toBe(true);
    const always = result('A', 'facts', 'fail', { checks: [{ id: 'outboundPrivacy', status: 'fail', always: true }] });
    expect(summarise([always], { thresholds }, 'mock').ok).toBe(false);
  });

  it('any case that could not run fails the run, and --strict fails on any failure', () => {
    expect(summarise([result('A', 'facts', 'error')], { thresholds }, 'mock').ok).toBe(false);
    expect(summarise([result('A', 'other', 'fail')], { thresholds }, 'mock', { strict: true }).ok).toBe(false);
  });
});
