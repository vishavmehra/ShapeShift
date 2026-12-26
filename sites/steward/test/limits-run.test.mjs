// T-126 (con S-05, constraints 12.3): the spec's four limits per message, run against the PINNED runtime, never a copy of it.
// sites/steward/test/limits.test.mjs reads the numbers out of the source; this file drives the real runtime functions
// (consumeRemoteBudget, dispatchToolCall, runAgent, DeadlineClock, RemoteRegistry) the way stop-notices.test.mjs drives the
// real TraceBus. The composition below is built from the numbers in the pinned engine.js, so a runtime bump that moves one
// fails here. Not covered here: a whole model-driven message that really reaches 4, 24 or 90 s (that needs a looping model).
import assert from "node:assert/strict";
import test from "node:test";
import { readJson, readText } from "./harness.mjs";
import { TraceBus } from "../runtime/trace.js";
import { RemoteRegistry } from "../runtime/remote.js";
import {
  DeadlineClock, OUT_OF_TIME, consumeAgentBudget, consumeRemoteBudget, dispatchToolCall, releaseRemoteBudget, runAgent,
} from "../runtime/runner.js";

const SPEC = { partnerCalls: 4, perPartner: 1, agentCalls: 24, deadlineMs: 90_000, depth: 5 };
const engine = readText("runtime/engine.js");
const pinned = (re) => Number(engine.match(re)?.[1].replaceAll("_", ""));
/** The message budget exactly as Engine.runTurn starts it, with its numbers read from the pinned engine.js. */
const compositionAt = (now) => ({
  remoteCalls: 0,
  peerCalls: new Map(),
  maxRemoteCalls: pinned(/maxRemoteCalls: ([\d_]+),/),
  maxCallsPerPeer: pinned(/maxCallsPerPeer: ([\d_]+),/),
  agentCalls: 0,
  maxAgentCalls: pinned(/maxAgentCalls: ([\d_]+),/),
  deadline: now + pinned(/deadline: Date\.now\(\) \+ ([\d_]+),/),
});

const STEWARD = "https://steward.example";
const peerUrl = (n) => `https://peer${n}.example/net${n}`;
/** A tool context with the real trace bus, the real cycle and depth check, and a stub visitor and session. */
function arrange(composition, answer = "allow") {
  const trace = new TraceBus();
  const registry = new RemoteRegistry({ trace });
  const asked = [];
  const opened = [];
  const ctx = {
    trace, composition, baseOrigin: STEWARD, displayOrigin: "steward.example", slyData: {}, frontMan: "front",
    network: { name: "steward", getAgentSpec: () => ({}) },
    requestConsent: async (card) => {
      asked.push(card.peerOrigin);
      return answer;
    },
    resolveRemote: async (ref, chain) => {
      const { folder, name } = RemoteRegistry.peerOf(ref, STEWARD);
      registry.checkCycle(chain, folder, name);
      opened.push(ref);
      return { invoke: async () => ({ result: `answer from ${ref}`, slyData: {} }) };
    },
  };
  const call = (n, chain = [RemoteRegistry.keyOf(STEWARD, "steward")]) =>
    dispatchToolCall(ctx, { kind: "remote", url: peerUrl(n), label: `Peer ${n}` }, { request: "hello" }, "span", chain);
  const notes = (kind) => trace.events.filter((e) => e.phase === "note" && e.kind === kind);
  return { ctx, call, asked, opened, notes, registry };
}

test("the pinned engine starts each message with the spec's budget", () => {
  const c = compositionAt(0);
  assert.deepEqual(
    [c.maxRemoteCalls, c.maxCallsPerPeer, c.maxAgentCalls, c.deadline],
    [SPEC.partnerCalls, SPEC.perPartner, SPEC.agentCalls, SPEC.deadlineMs],
  );
  assert.equal(new RemoteRegistry().maxDepth, SPEC.depth);
  assert.ok(engine.includes("new RemoteRegistry({ trace: this.trace })"), "the engine keeps the default depth");
});

test("partner calls: four run, the fifth is skipped before any card and no session opens", async () => {
  const { call, asked, opened, notes } = arrange(compositionAt(Date.now()));
  const answers = [];
  for (let n = 1; n <= SPEC.partnerCalls; n++) answers.push(await call(n));
  assert.deepEqual(answers, [1, 2, 3, 4].map((n) => `answer from ${peerUrl(n)}`));
  const fifth = await call(5);
  assert.match(fifth, /^Skipped Peer 5: the per-query limit of 4 third-party calls was reached\./);
  assert.equal(asked.length, SPEC.partnerCalls, "the visitor is not asked about a call that will not run");
  assert.equal(opened.length, SPEC.partnerCalls, "the fifth peer is never fetched");
  const [note] = notes("composition_limit");
  assert.equal(note.remoteCalls, SPEC.partnerCalls);
});

test("partner calls: one per partner, and a declined card gives its place back", async () => {
  const same = arrange(compositionAt(Date.now()));
  await same.call(1);
  assert.match(await same.call(1), /^Skipped Peer 1: that network was already consulted for this query\./);
  assert.equal(same.asked.length, 1);

  const declined = arrange(compositionAt(Date.now()), "decline");
  for (let n = 1; n <= SPEC.partnerCalls + 2; n++) {
    assert.match(await declined.call(n), /^The user declined to contact /);
  }
  assert.equal(declined.asked.length, SPEC.partnerCalls + 2, "a decline never uses up the four");
  assert.equal(declined.ctx.composition.remoteCalls, 0);
  const composition = compositionAt(Date.now());
  assert.equal(consumeRemoteBudget(composition, "k"), null);
  releaseRemoteBudget(composition, "k");
  assert.equal(consumeRemoteBudget(composition, "k"), null, "released, so the same peer may be asked again");
});

test("a message that asks one listed site (the taxi) spends one of the four partner calls", async () => {
  const taxi = readJson("data/peers.json").peers.find((peer) => peer.id === "taxi");
  const { ctx } = arrange(compositionAt(Date.now()));
  const url = `${taxi.origin}/${taxi.network}`;
  await dispatchToolCall(ctx, { kind: "remote", url, label: "Taxi" }, { request: "hello" }, "span", [RemoteRegistry.keyOf(STEWARD, "steward")]);
  assert.equal(ctx.composition.remoteCalls, 1);
  assert.equal(SPEC.partnerCalls - ctx.composition.remoteCalls, 3, "three left");
});

test("agent calls: twenty-four run, the twenty-fifth is refused, and runAgent says so before any model call", async () => {
  const composition = compositionAt(Date.now());
  for (let n = 1; n <= SPEC.agentCalls; n++) assert.equal(consumeAgentBudget(composition), null, `call ${n}`);
  assert.equal(consumeAgentBudget(composition), "the per-query limit of 24 agent invocations was reached");
  assert.equal(composition.agentCalls, SPEC.agentCalls, "a refused call is not counted");
  const { ctx, notes } = arrange(composition);
  const result = await runAgent(ctx, "helper", "hello", "span", []);
  assert.match(result.text, /^Skipped helper: the per-query limit of 24 agent invocations was reached\./);
  const [note] = notes("composition_limit");
  assert.equal(note.agentCalls, SPEC.agentCalls);
});

test("time: the budget refuses at 90 s exactly, not a moment before", () => {
  const start = 1_000_000;
  const composition = compositionAt(start);
  const last = start + SPEC.deadlineMs - 1;
  assert.equal(consumeAgentBudget(composition, last), null);
  assert.equal(consumeRemoteBudget(composition, "a", last), null);
  assert.equal(consumeAgentBudget(composition, start + SPEC.deadlineMs), "the 90-second query deadline was reached");
  assert.equal(consumeRemoteBudget(composition, "b", start + SPEC.deadlineMs), "the composition deadline was reached");
});

test("time: the clock aborts a model call at the deadline and says why; one still in time is left running", () => {
  const late = new DeadlineClock({ deadline: Date.now() - 1 });
  assert.equal(late.signal.aborted, true);
  assert.equal(late.signal.reason.name, "TimeoutError");
  assert.equal(late.signal.reason.message, OUT_OF_TIME);
  late.end();

  const inTime = new DeadlineClock(compositionAt(Date.now()));
  try {
    assert.equal(inTime.signal.aborted, false);
  } finally {
    inTime.end();
  }
  assert.equal(inTime.timer, null, "ended for good: no timer outlives the message");
});

test("depth: four networks in a chain may call a fifth, and a sixth hop is refused, as is a repeat", async () => {
  const registry = new RemoteRegistry();
  const chainOf = (length) => Array.from({ length }, (_, i) => RemoteRegistry.keyOf(`https://hop${i}.example`, `net${i}`));
  assert.doesNotThrow(() => registry.checkCycle(chainOf(SPEC.depth - 1), "https://next.example", "net"));
  assert.throws(() => registry.checkCycle(chainOf(SPEC.depth), "https://next.example", "net"), { code: "COMPOSITION_DEPTH" });
  assert.throws(() => registry.checkCycle(chainOf(2), "https://hop1.example", "net1"), { code: "COMPOSITION_CYCLE" });

  const { call, opened } = arrange(compositionAt(Date.now()));
  const skipped = await call(1, chainOf(SPEC.depth));
  assert.match(skipped, /^Skipped Peer 1: that network is already in this request's call chain\./);
  assert.equal(opened.length, 0, "no peer file is fetched past the depth");
});

test("nothing the Steward lists can call on: every listed site has no peers of its own, so a message is 2 deep", () => {
  const peers = readJson("data/peers.json").peers;
  assert.equal(new Set(peers.map((peer) => peer.id)).size, peers.length, "each peer is one tool, so one call each");
  const manifests = {
    hotel: JSON.parse(readText("../hotel/agent-manifest.json")),
    taxi: JSON.parse(readText("../taxi/agent-manifest.json")),
    listing: readJson("test/fixtures/listing-agent-manifest.json"),
  };
  for (const [site, manifest] of Object.entries(manifests)) assert.deepEqual(manifest.allowed_peers, [], `${site} calls no one`);
  assert.deepEqual(peers.map((peer) => peer.id).sort(), Object.keys(manifests).sort(), "every listed site is checked");
});
