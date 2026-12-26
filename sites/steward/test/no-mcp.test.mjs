// NEW-38, T-693 (security-p1 "kind mcp consent"): the Steward's consent vetting covers kind "network" only
// (js/assistant.js, AssistantMount.consent, line 116), while the runtime also asks consent with kind "mcp"
// (runtime/runner.js, discover and call). That path cannot run today because the network lists no MCP tool.
// This test pins that fact, so adding one cannot slip past the vetting by accident.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AgentNetwork } from "../runtime/kernel.js";
import { readJson, siteDir } from "./harness.mjs";

const config = readJson("steward.network.json");
const network = new AgentNetwork(config, "steward");
const HOW = "Extend vetOutgoing and the kind check in sites/steward/js/assistant.js (AssistantMount.consent, line 116: only kind \"network\" is vetted) before adding an MCP tool; the runtime asks consent with kind \"mcp\" too (runner.js).";

/** Every tool reference of every entry, as the runtime sees them. */
const refs = config.tools.flatMap((entry) => (Array.isArray(entry.tools) ? entry.tools.map((ref) => ({ entry: entry.name, ref })) : []));

test("steward.network.json has no MCP tool, by the runtime's own rule (isMcpTool)", () => {
  assert.ok(refs.length > 0, "the network lists tools, so the check is not vacuous");
  const found = refs.filter(({ ref }) => network.classifyTool(ref).kind === "mcp").map(({ entry, ref }) => `${entry}: ${JSON.stringify(ref)}`);
  assert.deepEqual(found, [], `MCP tool in steward.network.json. ${HOW}`);
});

test("no MCP server or tool is named anywhere in the network or its HOCON", () => {
  for (const [name, text] of [["steward.network.json", JSON.stringify(config)], ["steward.hocon", readFileSync(`${siteDir}steward.hocon`, "utf8")]]) {
    assert.doesNotMatch(text, /mcp/i, `${name} mentions MCP. ${HOW}`);
  }
});

test("the rule would see an MCP tool if one were added (negative control)", () => {
  assert.equal(network.classifyTool("https://partner.example/mcp").kind, "mcp", "a URL with an mcp path segment");
  assert.equal(network.classifyTool("https://mcp.partner.example/tools").kind, "mcp", "a URL with an mcp host label");
  assert.equal(network.classifyTool({ url: "https://partner.example/api" }).kind, "mcp", "an object entry");
  assert.notEqual(network.classifyTool("https://partner.example/agents/host").kind, "mcp", "a partner agent is not an MCP tool");
});
