// B-131 (T-427): the four stops of spec 6.7 reach the visitor as one notice each, once, in the page's own words. This runs
// js/stop-notices.js against the runtime's real TraceBus, and pins the runtime's own wording it listens for, so a bump of the
// pinned runtime that rewords a stop fails here instead of going silent. The live-region and once-on-screen checks in a
// browser are tests/e2e/stop-notice.spec.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { readJson, readText } from "./harness.mjs";
import { TraceBus } from "../runtime/trace.js";
import { startStopNotices, stopOf } from "../js/stop-notices.js";

const KEYS = ["stop.denied", "stop.budget", "stop.invalid", "stop.cycle"];
const en = readJson("copy/en.json");
const hi = readJson("copy/hi.json");

/** A region with just what the module uses, and the words it holds. */
function arrange() {
  const children = [];
  const region = {
    ownerDocument: { createElement: () => ({ textContent: "" }) },
    append: (node) => children.push(node),
    replaceChildren: () => children.splice(0),
  };
  const trace = new TraceBus();
  const notices = startStopNotices({ trace, region, t: (key) => en[key].text });
  return { trace, notices, said: () => children.map((child) => child.textContent) };
}
const CALL_CHAIN = "Skipped Seabreeze Hotel: that network is already in this request's call chain. Continue with available results and do not retry it.";
const toolSpan = (trace, toolKind = "remote network") => trace.start("tool", { toolKind, tool: "x" });

test("the runtime still says each stop in the words this listens for", () => {
  const [runner, engine] = [readText("runtime/runner.js"), readText("runtime/engine.js")];
  assert.match(runner, /trace\.note\("composition_limit"/);
  assert.match(runner, /trace\.note\("composition_skip"/);
  assert.ok(runner.includes("that network is already in this request's call chain."));
  assert.match(runner, /remote: "remote network"/);
  assert.ok(engine.includes("failed validation: "));
  assert.ok(engine.includes("allowed_peers; refusing to contact it."));
  assert.match(engine, /trace\.start\("run"/);
  assert.match(engine, /trace\.start\("remote_fetch"/);
});

test("each stop has its own words in both languages, with no placeholder and no word of the runtime's", () => {
  const english = KEYS.map((key) => en[key]?.text);
  assert.ok(english.every(Boolean));
  assert.equal(new Set(english).size, KEYS.length);
  KEYS.forEach((key, i) => {
    assert.ok(hi[key]?.text && hi[key].text !== english[i], `${key} has its own Hindi`);
    assert.ok(!/⟦|\{/.test(english[i]) && !/⟦|\{/.test(hi[key].text), `${key} has no placeholder`);
  });
  for (const runtimeWords of ["is not in steward", "already consulted for this query", "failed validation", "already in this request"]) {
    assert.ok(!english.some((text) => text.toLowerCase().includes(runtimeWords)), `no notice repeats "${runtimeWords}"`);
  }
});

test("a budget note, a skip note, an invalid network and an unlisted one each give their own notice", () => {
  const { trace, said } = arrange();
  trace.start("run", {});
  trace.note("composition_limit", { reason: "that network was already consulted for this query" });
  trace.note("composition_skip", { reason: "already visited in this request" });
  const fetch = trace.start("remote_fetch", {});
  trace.fail(fetch, new Error("Network 'x' (h.test) failed validation: no front man"));
  const call = toolSpan(trace);
  trace.fail(call, new Error("Policy: evil.test is not in steward's allowed_peers; refusing to contact it."));
  assert.deepEqual(said(), ["stop.budget", "stop.cycle", "stop.invalid", "stop.denied"].map((key) => en[key].text));
});

test("a stop shows once, however often the runtime reports it", () => {
  const { trace, said } = arrange();
  trace.start("run", {});
  trace.note("composition_limit", {});
  trace.note("composition_limit", {});
  const fetch = trace.start("remote_fetch", {});
  trace.fail(fetch, new Error("Network 'x' (h.test) failed validation: a"));
  trace.fail(toolSpan(trace), new Error("Network 'x' (h.test) failed validation: a"));
  assert.deepEqual(said(), [en["stop.budget"].text, en["stop.invalid"].text]);
});

test("a cycle at the call is read from the tool's result, and only a call to another network's (a URL or a link slot)", () => {
  const { trace, said } = arrange();
  trace.start("run", {});
  for (const kind of ["REST (backend)", "agent", "MCP"]) trace.end(toolSpan(trace, kind), { resultPreview: CALL_CHAIN });
  assert.deepEqual(said(), []);
  trace.end(toolSpan(trace), { resultPreview: CALL_CHAIN });
  assert.deepEqual(said(), [en["stop.cycle"].text]);
  // A link slot's call is traced as "linked network" (runner.js toolKind), the kind a loop back through a link takes (tests/e2e/stop-notice.spec.ts, cycle).
  const again = arrange();
  again.trace.start("run", {});
  again.trace.end(toolSpan(again.trace, "linked network"), { resultPreview: CALL_CHAIN });
  assert.deepEqual(again.said(), [en["stop.cycle"].text]);
});

test("the site's own refusal of an unlisted site shows once, with or without the runtime's error after it", () => {
  const { trace, notices, said } = arrange();
  trace.start("run", {});
  notices.show("stop.denied");
  trace.fail(toolSpan(trace), new Error("Policy: evil.test is not in steward's allowed_peers; refusing to contact it."));
  assert.deepEqual(said(), [en["stop.denied"].text]);
});

test("the next turn starts with none, and the same stop shows again in it", () => {
  const { trace, said } = arrange();
  trace.start("run", {});
  trace.note("composition_limit", {});
  assert.equal(said().length, 1);
  trace.start("run", {});
  assert.deepEqual(said(), []);
  trace.note("composition_limit", {});
  assert.equal(said().length, 1);
});

test("a span inside a turn does not clear the turn's notices", () => {
  const { trace, said } = arrange();
  const run = trace.start("run", {});
  trace.note("composition_limit", {});
  trace.start("run", { parent: run });
  trace.start("agent", { parent: run });
  assert.equal(said().length, 1);
});

test("ordinary events give no notice: ok calls, other errors, other notes, a peer that only starts its answer with Skipped", () => {
  const { trace, said } = arrange();
  trace.start("run", {});
  trace.end(toolSpan(trace), { resultPreview: "Skipped lunch? The restaurant is open until ten." });
  trace.end(toolSpan(trace), { resultPreview: "The room costs 120 per night." });
  trace.fail(toolSpan(trace), new Error("The model took too long"));
  trace.note("consent", { decision: "declined" });
  trace.note("presentation_proposal", {});
  trace.end(trace.start("agent", {}), { error: "failed validation", resultPreview: CALL_CHAIN });
  assert.deepEqual(said(), []);
  for (const e of [null, undefined, "x", [], { phase: "end" }, { phase: "note" }]) assert.equal(stopOf(e), null);
});

test("stop() ends the listening", () => {
  const children = [];
  const trace = new TraceBus();
  const region = { ownerDocument: { createElement: () => ({}) }, append: (node) => children.push(node), replaceChildren: () => children.splice(0) };
  const { stop } = startStopNotices({ trace, region, t: (key) => key });
  stop();
  trace.note("composition_limit", {});
  assert.equal(children.length, 0);
});
