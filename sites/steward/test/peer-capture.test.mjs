// What the Steward collects from the runtime's trace for the "From <site>" region (D-149). It runs against the
// runtime's real TraceBus, so the shapes this relies on (a turn is a "run" span, a proposal is a
// "presentation_proposal" note) are the pinned runtime's own, not a copy of them.
import assert from "node:assert/strict";
import test from "node:test";
import { TraceBus } from "../runtime/trace.js";
import { capturePeerTurns, mergeProposals } from "../js/peer-capture.js";

const HOTEL = "shapeshift-hotel.pages.dev";
const TAXI = "shapeshift-taxi.pages.dev";
const choice = (id, ...titles) => ({ version: 1, components: [{ kind: "choice", id, options: titles.map((title) => ({ title, value: title })) }] });

/** One turn on a bus, the way engine.js:577 emits it: a "run" span, notes inside it, the span ended. */
function turn(trace, notes) {
  const id = trace.start("run", {});
  for (const note of notes) trace.note("presentation_proposal", { parent: id, ...note });
  trace.end(id);
  return id;
}

test("a turn's proposals arrive together, in order, when the run span ends, under the run's own id", () => {
  const trace = new TraceBus();
  const seen = [];
  capturePeerTurns(trace, (t) => seen.push(t));
  const id = turn(trace, [{ origin: HOTEL, presentation: choice("a", "Garden room") }, { origin: TAXI, presentation: choice("b", "Standard car") }]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].id, id);
  assert.deepEqual(seen[0].parts.map((p) => p.origin), [HOTEL, TAXI]);
});

test("a turn where nobody proposed anything calls nothing, and a null or non-object presentation is not a proposal", () => {
  const trace = new TraceBus();
  const seen = [];
  capturePeerTurns(trace, (t) => seen.push(t));
  turn(trace, []);
  turn(trace, [{ origin: HOTEL, presentation: null }, { origin: HOTEL, presentation: "text" }, { origin: HOTEL, presentation: [1] }]);
  assert.deepEqual(seen, []);
});

test("a proposal outside a turn is ignored, and each turn starts empty", () => {
  const trace = new TraceBus();
  const seen = [];
  capturePeerTurns(trace, (t) => seen.push(t));
  trace.note("presentation_proposal", { origin: HOTEL, presentation: choice("a", "stray") });
  turn(trace, [{ origin: HOTEL, presentation: choice("a", "one") }]);
  turn(trace, [{ origin: HOTEL, presentation: choice("a", "two") }]);
  assert.equal(seen.length, 2);
  assert.deepEqual(seen.map((t) => t.parts.length), [1, 1]);
  assert.equal(seen[1].parts[0].presentation.components[0].options[0].title, "two");
});

test("a late note of a turn that is still running belongs to that turn, not to the one that started after it (peer_hang)", () => {
  const trace = new TraceBus();
  const seen = [];
  capturePeerTurns(trace, (t) => seen.push(t));
  const first = trace.start("run", {});
  const firstAgent = trace.start("agent", { parent: first });
  const second = trace.start("run", {}); // the port let the first go; the runtime still runs it
  const secondAgent = trace.start("agent", { parent: second });
  trace.note("presentation_proposal", { parent: secondAgent, origin: HOTEL, presentation: choice("b", "second") });
  trace.note("presentation_proposal", { parent: firstAgent, origin: HOTEL, presentation: choice("a", "late") }); // arrives during the second
  trace.end(second);
  trace.end(first);
  assert.equal(seen.length, 2);
  assert.deepEqual(seen.map((t) => [t.id, t.parts.map((p) => p.presentation.components[0].options[0].title)]), [[second, ["second"]], [first, ["late"]]]);
});

test("dropOpen: a turn that is open when the port lets it go is never passed on, and the next turn is not affected", () => {
  const trace = new TraceBus();
  const seen = [];
  const listener = capturePeerTurns(trace, (t) => seen.push(t));
  const first = trace.start("run", {});
  listener.dropOpen();
  const second = trace.start("run", {});
  trace.note("presentation_proposal", { parent: second, origin: HOTEL, presentation: choice("b", "second") });
  trace.note("presentation_proposal", { parent: first, origin: HOTEL, presentation: choice("a", "late") });
  trace.end(second);
  trace.end(first);
  assert.deepEqual(seen.map((t) => [t.id, t.parts.length]), [[second, 1]]);
});

test("a handler that throws does not stop the next turn, and stop() ends the listening", () => {
  const trace = new TraceBus();
  let calls = 0;
  const listener = capturePeerTurns(trace, () => { calls += 1; throw new Error("the screen failed"); });
  turn(trace, [{ origin: HOTEL, presentation: choice("a", "x") }]);
  turn(trace, [{ origin: HOTEL, presentation: choice("a", "y") }]);
  assert.equal(calls, 2);
  listener.stop();
  turn(trace, [{ origin: HOTEL, presentation: choice("a", "z") }]);
  assert.equal(calls, 2);
});

test("a hostile presentation is held for the one screen only: nothing is logged and nothing is written to the trace by this module", () => {
  const trace = new TraceBus();
  const logged = [];
  const originals = {};
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    originals[level] = console[level];
    console[level] = (...args) => logged.push(args);
  }
  try {
    capturePeerTurns(trace, () => {});
    const before = trace.events.length;
    turn(trace, [{ origin: HOTEL, presentation: { version: 1, components: [{ kind: "html", id: "x", html: "<img src=x onerror=alert(1)>" }] } }]);
    // The turn adds its own three events (start, one note, end); the module adds none.
    assert.equal(trace.events.length - before, 3);
  } finally {
    Object.assign(console, originals);
  }
  assert.deepEqual(logged, []);
});

test("mergeProposals: one presentation, the sites' names joined, a repeated component dropped word for word (ids aside)", () => {
  const names = { [HOTEL]: "Seabreeze Hotel", [TAXI]: "Harbour Taxis" };
  const parts = [
    { origin: HOTEL, presentation: choice("room", "Garden room", "Sea room") },
    { origin: HOTEL, presentation: choice("again", "Garden room", "Sea room") }, // the same answer, passed on under another id
    { origin: TAXI, presentation: choice("car", "Standard car") },
  ];
  const merged = mergeProposals(parts, (host) => names[host] ?? "", ", ");
  assert.equal(merged.name, "Seabreeze Hotel, Harbour Taxis");
  assert.deepEqual(merged.hosts, [HOTEL, TAXI]);
  assert.equal(merged.presentation.version, 1);
  assert.equal(merged.presentation.components.length, 2);
});

test("mergeProposals: a host it has no name for adds no name, and a presentation that is not version 1 goes through as one part to adapt", () => {
  const odd = { version: 2, components: [{ kind: "choice" }] };
  const merged = mergeProposals([{ origin: "unknown.example", presentation: odd }, { origin: HOTEL, presentation: choice("a", "x") }], (host) => (host === HOTEL ? "Seabreeze Hotel" : ""), ", ");
  assert.equal(merged.name, "Seabreeze Hotel");
  assert.deepEqual(merged.hosts, ["unknown.example", HOTEL]);
  assert.deepEqual(merged.presentation.components[0], odd);
  assert.equal(merged.presentation.components.length, 2);
});
