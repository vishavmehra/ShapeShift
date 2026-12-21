// Shared setup for the agentified-site tests (skill templates/tests, shaped for Harbour Taxis).
// Each .test.mjs file runs in its own process and imports this file, so each gets its own page.
// Not a test file: the runner glob "sites/taxi/test/*.test.*" does not match its name.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork } from "../runtime/kernel.js";
import { buildToolTable } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { StubDocument } from "./stub_document.mjs";
import { StubElement } from "./stub_element.mjs";

export const NETWORK_NAME = "harbour_taxis";
export const BASE = "http://localhost:8080";
// Taxi time 12:00 on 2026-12-21. Bookable pickup: 2026-12-21 (30 minutes on) to 2027-02-19.
export const START = Date.parse("2026-12-21T06:30:00Z");
export const RIDE = { pickup: "airport", dropoff: "seabreeze", pickupDate: "2027-02-10", pickupTime: "14:30", passengers: 2 };
export const DETAILS = { passengerName: "Asha Verma", passengerPhone: "+91 98765 43210" };

const fileOf = (relative) => fileURLToPath(new URL(`../${relative}`, import.meta.url));
export const readText = (relative) => readFileSync(fileOf(relative), "utf8");
export const readJson = (relative) => JSON.parse(readText(relative));

// The page's browser globals. The backend reads "now" from Date, so pin it (the site has no clock hook).
const memory = () => {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  };
};
export const clock = { now: START };
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [clock.now]));
  }

  static now() {
    return clock.now;
  }
};
for (const name of ["localStorage", "sessionStorage"]) {
  Object.defineProperty(globalThis, name, { value: memory(), writable: true, configurable: true });
}
globalThis.location = new URL(`${BASE}/`);
globalThis.fetch = async (url) => ({ ok: true, json: async () => JSON.parse(readFileSync(fileURLToPath(url), "utf8")) });
// Page scripts touch the document when they load. The stand-in knows the ids in index.html, so a
// mistyped id fails instead of passing silently.
globalThis.document = StubDocument.fromHtml(readText("index.html"), `${BASE}/`);

const { registerActions } = await import("../site-actions.js");
const { loadSite } = await import("../js/site.js");
const { gate, ledger } = await import("../js/write-gate.js");
const { AssistantMount } = await import("../js/assistant.js");
const { ScriptedModel } = await import("./scripted_model.mjs");
export { AssistantMount, gate, ledger, loadSite, ScriptedModel };

// The runtime adds the chat input; give the page code a stand-in to put focus back in.
export const chatInput = new StubElement("textarea");
export const approve = async () => true;
export const decline = async () => false;

/** Start a fresh tab: empty storage, the start time, no dialog installed, no half-finished answers. */
export async function resetTab() {
  localStorage.clear();
  sessionStorage.clear();
  clock.now = START;
  gate.askWrite = decline;
  ledger.clear();
  AssistantMount.defaultReview = decline;
  AssistantMount.site = await loadSite();
  chatInput.focused = false;
  document.provide("#ns-input", [chatInput]);
  return AssistantMount.site;
}

export async function load() {
  const config = readJson(`${NETWORK_NAME}.network.json`);
  const manifest = readJson("agent-manifest.json");
  return { config, manifest, network: new AgentNetwork(config, NETWORK_NAME) };
}

export const scope = () => ({ base: BASE, network: NETWORK_NAME });

/** A registry with the site's actions registered, as the runtime registers them. */
export async function registry() {
  const actions = new ActionRegistry();
  await registerActions({ register: actions.register.bind(actions, scope()) });
  return actions;
}

/** The runner context the engine would pass to runAgent. slyData is what a host such as a vault supplies. */
export function context(loaded, actions, model, confirm, slyData) {
  const network = loaded.network;
  return {
    network,
    manifest: loaded.manifest,
    actions,
    baseOrigin: BASE,
    displayOrigin: new URL(BASE).host,
    trace: new TraceBus(),
    isTop: true,
    frontMan: network.findFrontMan(),
    history: [],
    llm: model,
    confirmWebsiteActions: confirm,
    slyData,
  };
}

/** The tool for a website action as the agent that lists it is offered it (the reads sit on fare_agent), or undefined. */
export async function tool(loaded, ctx, name) {
  const owner = loaded.config.tools.map((agent) => agent.name).find((agent) => loaded.network.getAgentSpec(agent).tools.includes(`website_${name}`));
  if (!owner) return undefined;
  const table = await buildToolTable(ctx, loaded.network.getAgentSpec(owner), [], null);
  return table.toolByName.get(`website_${name}`);
}

export function ref(actions, name) {
  const entry = actions.catalog(scope()).find((candidate) => candidate.name === name);
  if (!entry) throw new Error(`Action ${name} is not registered.`);
  return entry.ref;
}

/** Run one action straight through the registry (no model), approving any confirmation. */
export async function call(actions, name, args, confirm = approve, slyData) {
  const plan = actions.prepare({ kind: "action", action: ref(actions, name), arguments: args });
  if (slyData) plan[0].slyData = slyData;
  const receipts = await actions.execute(plan, confirm, `test-${name}`);
  return receipts?.[0];
}

export const storedState = () => localStorage.getItem("harbourtaxis.demo.v1");

/** Dialogs the page code has opened and not removed. */
export const openDialogs = () => document.body.children.filter((child) => child.tag === "dialog" && !child.removed);

/** Wait until a dialog is open (the runtime reaches the dialog after a few awaits). Answered dialogs are removed. */
export async function nextDialog(before = 0) {
  for (let turn = 0; turn < 50 && openDialogs().length === before; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(openDialogs().length > before, "No dialog opened.");
  return openDialogs().at(-1);
}

/** The label and value pairs a dialog shows, in order. */
export function dialogDetails(dialog) {
  const list = dialog.children.find((child) => child.tag === "dl");
  const pairs = [];
  for (let at = 0; at < list.children.length; at += 2) {
    pairs.push([list.children[at].textContent, list.children[at + 1].textContent]);
  }
  return pairs;
}

/** Press the dialog's button with this label, or Escape when the label is null. */
export function press(dialog, label) {
  if (label === null) return dialog.pressEscape();
  const button = dialog.querySelectorAll("button").find((candidate) => candidate.textContent === label);
  assert.ok(button, `The dialog has no "${label}" button.`);
  return button.dispatch("click");
}

/** Forget which page elements were focused, so a test can see what one call focuses. */
export function clearFocus() {
  for (const element of document.elements.values()) element.focused = false;
}

/** The ids of page elements that page code focused since clearFocus(). */
export const focusedIds = () => [...document.elements].filter(([, element]) => element.focused).map(([id]) => id);

/** Run an action as the model's tool: the runner's own dispatch, with a confirm handler and sly_data. */
export async function asTool(loaded, actions, name, args, { confirm = approve, slyData } = {}) {
  const ctx = context(loaded, actions, new ScriptedModel([]), confirm, slyData);
  const entry = await tool(loaded, ctx, name);
  assert.ok(entry, `website_${name} is not offered.`);
  const { dispatchToolCall } = await import("../runtime/runner.js");
  return dispatchToolCall(ctx, entry, args, null, []);
}
