// The spec's call limits (con S-05, §12.3) live in the pinned runtime, which we never edit. This pins the numbers
// the Steward's "peers only answer, one call each" claim leans on, so a runtime bump that moved one would fail here
// instead of silently changing what a visitor's single request can cost.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { siteDir } from "./harness.mjs";

const runtime = (file) => readFileSync(join(siteDir, "runtime", file), "utf8");

test("one request may make 4 partner calls (1 per partner), 24 agent calls and runs for 90 s", () => {
  const engine = runtime("engine.js");
  assert.match(engine, /maxRemoteCalls: 4,/);
  assert.match(engine, /maxCallsPerPeer: 1,/);
  assert.match(engine, /maxAgentCalls: 24,/);
  assert.match(engine, /deadline: Date\.now\(\) \+ 90_000,/);
});

test("a chain of partners may be 5 deep and no deeper", () => {
  assert.match(runtime("remote.js"), /maxDepth = 5,/);
});
