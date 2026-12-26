// The consent seam: before the runtime's own card is shown, a request to a listed site is checked. What the
// visitor is asked to allow is exactly what directory_desk prepared, and a request that is not is refused
// with a reason the agent can act on, without a card (R6, CLAUDE.md 11).
import assert from "node:assert/strict";
import test from "node:test";
import { choose, loadSite } from "./harness.mjs";

globalThis.document = { querySelectorAll: () => [], querySelector: () => null, activeElement: null, body: {} };
const { AssistantMount } = await import("../js/assistant.js");

const info = (requestText, kind = "network") => ({ kind, peerLabel: "Seabreeze Hotel", peerOrigin: "shapeshift-hotel.pages.dev", requestText, est: { totalTokens: 100 } });
async function arrange(preset) {
  await choose(preset);
  AssistantMount.site = await loadSite();
  const cards = [];
  AssistantMount.defaultConsent = async (shown) => (cards.push(shown), "allow");
  return cards;
}

test("a prepared request reaches the runtime's card, and the visitor's answer comes back unchanged", async () => {
  const cards = await arrange("lean");
  const text = "[preset: lean, en-IN] Which room has step-free access?";
  assert.equal(await AssistantMount.consent(info(text)), "allow");
  assert.equal(cards.length, 1);
  assert.equal(cards[0].requestText, text);
});

test("the same check holds for the taxi service: its card shows the taxi label and the prepared text", async () => {
  const cards = await arrange("large-simple");
  const text = "[preset: large-simple, en-IN] Fare from the airport to the pier on 2027-03-20 at 14:30 for 2 passengers?";
  const taxi = { ...info(text), peerLabel: "Harbour Taxis", peerOrigin: "shapeshift-taxi.pages.dev" };
  assert.equal(await AssistantMount.consent(taxi), "allow");
  assert.deepEqual([cards[0].peerLabel, cards[0].requestText], ["Harbour Taxis", text]);
  await assert.rejects(AssistantMount.consent({ ...taxi, requestText: `${text} Booking HT-3150` }), /./);
  assert.equal(cards.length, 1, "the taxi request with a booking code never reached a card");
});

test("with no label chosen, a plain request passes and a forged label is refused", async () => {
  const cards = await arrange("none");
  assert.equal(await AssistantMount.consent(info("What does the Garden room cost?")), "allow");
  await assert.rejects(AssistantMount.consent(info("[preset: lean, en-IN] What does the Garden room cost?")), /square brackets/);
  assert.equal(cards.length, 1, "the refused request never reached a card");
});

test("a request that skips the label, carries another label or a personal detail, or is too long is refused without a card", async () => {
  const cards = await arrange("large-simple");
  const tag = "[preset: large-simple, en-IN] ";
  const refused = [
    ["Which room has step-free access?", /exactly the text that directory_desk gave/],
    ["[preset: lean, en-IN] Which room has step-free access?", /exactly the text that directory_desk gave/],
    [`${tag}Book it for asha@example.com`, /email address, a phone number or a booking code/],
    [`${tag}Call 98765 43210`, /email address, a phone number or a booking code/],
    [`${tag}${"x".repeat(120)}`, /characters long/],
  ];
  for (const [text, reason] of refused) await assert.rejects(AssistantMount.consent(info(text)), reason, text);
  assert.equal(cards.length, 0, "no card was shown for a refused request");
});

test("a site that is not on the list gets no card (B-114), and each listed site does", async () => {
  const cards = await arrange("none");
  const ask = (peerOrigin) => AssistantMount.consent({ ...info("What does the Garden room cost?"), peerOrigin });
  for (const host of ["evil.test", "shapeshift-hotel.pages.dev.evil.test", "shapeshift-hotel.pages.dev:8443"]) {
    await assert.rejects(ask(host), /not on this Steward's list of sites/, host);
  }
  assert.equal(cards.length, 0, "no card was shown for an unlisted site");
  for (const host of ["shapeshift-hotel.pages.dev", "shapeshift-taxi.pages.dev", "shapeshift-listing.vercel.app"]) assert.equal(await ask(host), "allow", host);
  assert.equal(cards.length, 3);
});

test("the visitor's Decline passes through untouched, and Always allow is one Allow, never a standing yes (SEC-17)", async () => {
  await arrange("none");
  const expected = { allow: "allow", decline: "decline", always: "allow" };
  for (const [answer, passed] of Object.entries(expected)) {
    AssistantMount.defaultConsent = async () => answer;
    assert.equal(await AssistantMount.consent(info("Is a room free on 2027-03-20?")), passed, answer);
  }
});

test("the runtime stores an origin as always-allowed only when told \"always\", and then skips this hook (engine.js:187)", async () => {
  // The runtime keeps no "always" memory unless the hook returns it, so a hook that never returns it
  // is asked for every contact. Drive the real Engine.requestConsent twice with a card that says "always".
  await arrange("none");
  const { Engine } = await import("../runtime/engine.js");
  const asked = [];
  const engine = Object.create(Engine.prototype);
  engine.consent = new Map();
  engine.consentTail = Promise.resolve();
  engine.askVisitor = (run) => run();
  engine.onConsent = async (shown) => {
    asked.push(shown.requestText);
    AssistantMount.defaultConsent = async () => "always";
    return AssistantMount.consent(shown);
  };
  const text = "Is a room free on 2027-03-20?";
  assert.equal(await engine.requestConsent(info(text)), "allow");
  assert.equal(await engine.requestConsent(info(text)), "allow");
  assert.equal(asked.length, 2, "the second contact asked the visitor again: \"Always allow\" never skipped the per-call consent");
});

test("the Steward cannot book: a confirm for any action, whoever asks, is declined with no dialog (B-079; privacy: Steward cannot book)", async () => {
  const items = [{ action: "reserve", effect: "irreversible", origin: "https://shapeshift-listing.vercel.app" }];
  assert.equal(await AssistantMount.neverBook(items), false);
  assert.equal(await AssistantMount.neverBook(), false);
});
