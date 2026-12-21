// R6 for the taxi service: what the visitor is told about their name and phone, and that the site keeps
// to it. The passenger's details reach book_ride as sly_data only; they are not in a prompt, an action
// description, the stored state, the trace or a log.
import assert from "node:assert/strict";
import test from "node:test";
import { DETAILS, RIDE, approve, asTool, call, context, gate, load, readJson, readText, registry, resetTab, ScriptedModel, storedState } from "./site_harness.mjs";

test("the notices say what is kept and what the assistant is given", () => {
  const copy = readJson("copy/en.json");
  assert.match(copy["assistant.note"].text, /The assistant is not given your name or phone number\. Do not type them in this chat\./);
  assert.match(copy["assistant.note"].text, /does not keep them/);
  assert.match(copy["quote.privacy"].text, /not (kept|stored)|does not keep|never kept/i);
  assert.ok(readText("quote.html").includes(copy["quote.privacy"].text), "the fare page does not show the notice");
});

test("no prompt, tool description or schema mentions a profile, and none asks for the name or phone", async () => {
  const loaded = await load();
  const actions = await registry();
  await resetTab();
  const prompts = loaded.config.tools.map((agent) => agent.instructions ?? "").join("\n");
  assert.doesNotMatch(prompts, /\bprofile\b|\bability\b|\bmotor\b|tremor|dyslexia|screen reader/i, "a prompt mentions the visitor's needs");
  assert.match(prompts, /you must not ask for them/);
  for (const entry of actions.catalog({ base: "http://localhost:8080", network: "harbour_taxis" })) {
    const text = JSON.stringify([entry.description, entry.inputSchema]);
    assert.doesNotMatch(text, /profile|disab|health/i, entry.name);
    if (entry.name !== "book_ride") assert.doesNotMatch(text, /passenger(Name|Phone)/, `${entry.name} takes the passenger's details`);
  }
});

test("a booking leaves no name or phone in the stored state, the receipt, the trace or the console", async () => {
  const actions = await registry();
  await resetTab();
  gate.askWrite = approve;
  const loaded = await load();
  const logged = [];
  const originals = Object.fromEntries(["log", "info", "warn", "error", "debug"].map((name) => [name, console[name]]));
  for (const name of Object.keys(originals)) console[name] = (...args) => logged.push(args.map(String).join(" "));
  try {
    const quoteId = (await call(actions, "get_ride_quote", RIDE)).result.quoteId;
    const ctx = context(loaded, actions, new ScriptedModel([]), approve, DETAILS);
    const receipt = await asTool(loaded, actions, "book_ride", { quoteId, ...RIDE }, { confirm: approve, slyData: DETAILS });
    assert.equal(receipt.result.status, "confirmed");
    const everything = [storedState(), JSON.stringify(receipt), JSON.stringify(ctx.trace.export()), logged.join("\n"), JSON.stringify(sessionStorage.getItem("harbourtaxis.assistant.v1"))].join("\n");
    for (const secret of ["Asha", "Verma", "98765", "43210"]) assert.ok(!everything.includes(secret), `${secret} was kept or logged`);
  } finally {
    Object.assign(console, originals);
  }
});

test("the page scripts keep the passenger's details out of storage, the address and the console", () => {
  const quote = readText("js/quote.js");
  assert.doesNotMatch(quote, /localStorage|sessionStorage|console\./);
  // The booking link carries the reference and nothing else about the passenger.
  assert.match(quote, /booking\.html\?booking=\$\{encodeURIComponent\(out\.bookingId\)\}&new=1/);
  assert.doesNotMatch(readText("js/booking.js"), /passengerName|passengerPhone/);
  // A page asks for them in a form with a POST-free, address-free submit: the handler calls preventDefault.
  assert.match(quote, /event\.preventDefault\(\)/);
  assert.doesNotMatch(readText("quote.html"), /<form[^>]*\saction=/, "the details form posts or navigates");
});
