// The files around the network: the generated network and discovery files are current, there are two agents
// (D-106), every website action is listed by an agent, the partner is a named URL, and the page mounts the
// assistant without inline code or third-party origins.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { AgentNetwork } from "../runtime/kernel.js";
import { readJson, readText, siteDir } from "./harness.mjs";

// The pinned skill clone (agentic-web 59efd72). CI sets AGENTIC_WEB_CLONE; locally it sits in .cache/agentic-web.
const clone = process.env.AGENTIC_WEB_CLONE ?? join(siteDir, "../../.cache/agentic-web");
const build = join(clone, "skills/agentify-website/scripts/build_network.mjs");
const config = readJson("steward.network.json");
const manifest = readJson("agent-manifest.json");
const network = new AgentNetwork(config, "steward");
// The build also adds a toolbox entry per website action (no instructions); the agents are the entries with some.
const agents = Object.fromEntries(config.tools.filter((agent) => typeof agent.instructions === "string").map((agent) => [agent.name, agent]));

test("the generated network and discovery files match the HOCON and manifest (build_network.mjs --check)", {
  skip: !existsSync(build) && "the pinned agentic-web clone is not here: set AGENTIC_WEB_CLONE",
}, () => {
  const out = execFileSync(process.execPath, [build, "steward.hocon", "--manifest", "agent-manifest.json", "--check"], { cwd: siteDir, encoding: "utf8" });
  assert.match(out, /up to date/);
  assert.doesNotMatch(out, /wrote these files|differ|stale/i);
});

test("the network has two agents: the Steward, and directory_desk, which writes every outgoing request (D-106)", () => {
  assert.deepEqual(Object.keys(agents), ["steward_assistant", "directory_desk"]);
  assert.equal(manifest.networks[0].front_man, "steward_assistant");
  assert.deepEqual(agents.directory_desk.tools, ["website_prepare_request"]);
  assert.match(agents.directory_desk.instructions, /you do not use render_cruse/i);
  assert.match(agents.directory_desk.instructions, /Never write, add or change a presentation label yourself/);
  assert.equal(network.classifyTool("directory_desk").kind, "agent");
});

test("every manifest action is a website tool of exactly one agent, and no agent lists another", () => {
  const owners = new Map();
  for (const [name, agent] of Object.entries(agents)) {
    for (const ref of agent.tools.filter((t) => t.startsWith("website_"))) owners.set(ref, [...(owners.get(ref) ?? []), name]);
  }
  assert.deepEqual([...owners.keys()].sort(), manifest.actions.agentTools.map((a) => `website_${a}`).sort());
  for (const [ref, who] of owners) assert.equal(who.length, 1, `${ref} is listed by ${who}`);
});

test("the partner is called by its exact URL, only by the Steward, with the template's partner rules", () => {
  const partners = Object.values(agents).flatMap((agent) => agent.tools.filter((ref) => /^https?:\/\//.test(ref)).map((ref) => [agent.name, ref]));
  assert.deepEqual(partners.map(([name]) => name), partners.map(() => "steward_assistant"));
  for (const [, url] of partners) assert.equal(network.classifyTool(url).kind, "remote", url);
  // The network file keeps {placeholders}; the browser expands them from commondefs.
  assert.match(config.commondefs.replacement_strings.partner_rules, /Partner tools ask another site's assistant/);
  assert.match(agents.steward_assistant.instructions, /\{partner_rules\}/);
  assert.doesNotMatch(agents.directory_desk.instructions, /\{partner_rules\}/);
});

test("no agent passes private context: the network names no sly_data rule at all (6.6 negative half)", () => {
  assert.doesNotMatch(readText("steward.network.json"), /sly_data|"allow"|to_downstream|to_upstream/);
  assert.doesNotMatch(readText("steward.hocon"), /sly_data|to_downstream|to_upstream/);
});

test("the router is the site's own proxy with the visitor's own key as the other way (D-104, D-105)", () => {
  assert.deepEqual(manifest.llm_router, { base_url: "/llm/v1", publisher_funded: true, mock: false, byok_router: "https://api.otari.ai/api/v1" });
  assert.equal(manifest.deployment.direct_byok, true);
  assert.equal(config.llm_config.model_name, "ss-concierge", "an alias, never a provider's model name");
  assert.equal(manifest.peer_policy.mode, "closed");
});

test("the discovery files name this network, share no actions, and the manifest points at the actions module", () => {
  assert.equal(manifest.actions.module, "./site-actions.js");
  assert.equal(manifest.actions.bridge, "./bridge/action-bridge.html");
  assert.deepEqual(readJson("bridge/agent-manifest.json").networks, [{ name: "steward" }]);
  assert.equal(readJson("bridge/agent-manifest.json").actions.module, undefined, "the bridge shares nothing: no module");
  assert.deepEqual(readJson("links.json"), { version: 1, networks: { steward: {} } });
  assert.equal(readJson(".well-known/nsdeploy.json").exports[0].network, "steward");
  assert.equal(readJson("agent-mcp.json").available, false);
  assert.ok(!existsSync(join(siteDir, "bridge/bridge-actions.js")));
});

test("the home page mounts the assistant, the privacy page does not", () => {
  const home = readText("index.html");
  assert.match(home, /<section id="assistant"[^>]*aria-labelledby="assistant-heading"/);
  assert.match(home, /<div id="agent-app"/);
  assert.match(home, /<script type="module" src="js\/assistant\.js"><\/script>/);
  assert.match(home, /<link rel="stylesheet" href="css\/assistant\.css">/);
  assert.match(home, /<p id="assistant-status" role="status">/);
  const ui = readText("runtime/ui.js");
  assert.ok(ui.includes("ns-input") && ui.includes("ns-send"), "the runtime no longer builds #ns-input and #ns-send");
  assert.ok(!readText("privacy.html").includes("assistant.js"));
  assert.ok(readText("privacy.html").includes('href="index.html#assistant"'));
});
