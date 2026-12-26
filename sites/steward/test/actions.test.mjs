// The two actions: both read, honest, and nothing but a closed preset label leaves the page.
import assert from "node:assert/strict";
import test from "node:test";
import { call, choose, loadSite, readJson, registry } from "./harness.mjs";
import { TAG_PATTERN } from "../js/prefs.js";

test("exactly the manifest's two actions are registered, both read-only", async () => {
  const actions = await registry();
  const catalog = actions.catalog({ base: "http://localhost:8883", network: "steward" });
  assert.deepEqual(catalog.map((a) => a.name).sort(), [...readJson("agent-manifest.json").actions.agentTools].sort());
  for (const entry of catalog) assert.equal(entry.effect, "read", `${entry.name} must not claim to change anything`);
});

test("list_sites names each listed site with its tool and its own link", async () => {
  const actions = await registry();
  const receipt = await call(actions, "list_sites");
  assert.equal(receipt.status, "succeeded");
  const { sites } = receipt.result;
  const peers = readJson("data/peers.json");
  assert.equal(sites.length, peers.peers.length);
  const hotel = sites.find((s) => s.id === "hotel");
  assert.deepEqual(hotel, {
    id: "hotel",
    name: "Seabreeze Hotel",
    offers: (await loadSite()).t("sites.hotel.offers"),
    tool: "seabreeze_hotel",
    link: `${peers.peers[0].origin}/`,
  });
  const taxi = sites.find((s) => s.id === "taxi");
  assert.deepEqual(taxi, {
    id: "taxi",
    name: "Harbour Taxis",
    offers: (await loadSite()).t("sites.taxi.offers"),
    tool: "harbour_taxis",
    link: `${peers.peers[1].origin}/`,
  });
});

test("prepare_request adds the chosen label, and only that, in front of the task", async () => {
  const actions = await registry();
  const task = "Which room has step-free access and what does it cost a night?";
  const cases = [
    ["none", task],
    ["lean", `[preset: lean, en-IN] ${task}`],
    ["large-simple", `[preset: large-simple, en-IN] ${task}`],
    ["one-step", `[preset: one-step, en-IN] ${task}`],
  ];
  for (const [preset, expected] of cases) {
    await choose(preset);
    const receipt = await call(actions, "prepare_request", { task });
    assert.equal(receipt.status, "succeeded");
    assert.deepEqual(receipt.result, { ok: true, request: expected }, preset);
    assert.ok(expected.length <= 140);
    if (preset !== "none") assert.match(`${expected.slice(0, expected.indexOf("] ") + 2)}`, TAG_PATTERN);
  }
});

test("a taxi task gets the same label, and fits the card with the date, time, stops and passengers", async () => {
  const actions = await registry();
  await choose("one-step");
  const task = "Fare from the airport to the pier on 2027-03-20 at 14:30 for 2 passengers?";
  const receipt = await call(actions, "prepare_request", { task });
  assert.deepEqual(receipt.result, { ok: true, request: `[preset: one-step, en-IN] ${task}` });
  assert.ok(receipt.result.request.length <= 140);
});

test("prepare_request refuses a personal detail, a forged label and a request longer than the card, and sends nothing", async () => {
  const actions = await registry();
  await choose("lean");
  const refused = {
    brackets: ["[preset: one-step, en-IN] hello", "Ask [x] for rooms"],
    personal: [
      "Book it for asha@example.com",
      "Call me on 98765 43210 about a room",
      "My number is +91 9876543210",
      "Booking code HT-4F7K2, any change?",
      "Reference 123456 for the hotel",
      "Look up taxi booking HT-3150",
      "Ring the driver on 0044 7700 900123 about the airport pickup",
    ],
    length: ["a".repeat(200)],
    empty: ["   "],
  };
  for (const [code, tasks] of Object.entries(refused)) {
    for (const task of tasks) {
      const { result } = await call(actions, "prepare_request", { task });
      assert.equal(result.ok, false, task);
      assert.equal(result.code, code, task);
      assert.ok(!("request" in result), `${task}: a refusal carries nothing to send`);
      assert.ok(result.reason.length > 10);
    }
  }
  // A date and plain numbers are not personal.
  const { result } = await call(actions, "prepare_request", { task: "Is a room free for 2 guests for 2 nights from 2027-03-20, under 9000 rupees?" });
  assert.equal(result.ok, true);
});

test("the label has room for the card: tag plus task never passes 140 characters", async () => {
  const actions = await registry();
  await choose("large-simple");
  const room = 140 - "[preset: large-simple, en-IN] ".length;
  assert.equal((await call(actions, "prepare_request", { task: "x".repeat(room) })).result.ok, true);
  const over = (await call(actions, "prepare_request", { task: "x".repeat(room + 1) })).result;
  assert.equal(over.ok, false);
  assert.equal(over.code, "length");
  assert.match(over.reason, new RegExp(`${room + 1}.*${room}`));
});

test("the choice is a closed value: a stray id or broken storage means tell sites nothing", async () => {
  const site = await loadSite();
  site.prefs.set("lean");
  assert.equal(site.prefs.set("../../x"), "lean", "an unknown id is ignored");
  sessionStorage.setItem("steward.prefs.v1", "{not json");
  assert.equal(site.prefs.get(), "none");
  sessionStorage.setItem("steward.prefs.v1", JSON.stringify({ preset: "<script>" }));
  assert.equal(site.prefs.get(), "none");
  assert.equal(site.prefs.tag(), "");
});

// The profile's note is a whole phrase, not the bare word "wheelchair": that word is in the taxi's public description (sites.taxi.offers, "the notice a
// wheelchair-accessible vehicle needs"), which list_sites shows on purpose. A leak copies the stored value, so the phrase finds it as surely as the word did.
const SENTINELS = ["Asha Verma", "asha@example.com", "tapMs=410", "uses a wheelchair, profile note 7"];

/** The stored profile and vault hold the sentinels; the actions run; what they answered is read as one text, the way the leak check reads it. */
async function answers(task) {
  localStorage.setItem("needs.profile.v1", JSON.stringify({ name: SENTINELS[0], email: SENTINELS[1], ability: SENTINELS[2], note: SENTINELS[3] }));
  sessionStorage.setItem("needs.vault.v1", SENTINELS.join("|"));
  const actions = await registry();
  await choose("one-step");
  return JSON.stringify([await call(actions, "list_sites"), await call(actions, "prepare_request", { task })]);
}
const leaked = (seen) => SENTINELS.filter((value) => seen.includes(value));

test("no profile, name, email or ability value reaches an action result, whatever is in storage", async () => {
  const seen = await answers("What rooms are free on 2027-03-20 for two guests?");
  assert.deepEqual(leaked(seen), [], "a stored value leaked into an action result");
  assert.ok(seen.includes("wheelchair-accessible vehicle"), "the public taxi description is in the result: the word alone cannot be a sentinel");
});

test("negative control (R6): the leak check flags the profile note when a result carries it, through the same path, and only that value", async () => {
  // prepare_request echoes its task, so a result that copied the stored note looks exactly like this one.
  const seen = await answers(SENTINELS[3]);
  assert.deepEqual(leaked(seen), [SENTINELS[3]], "the note is found, and nothing else is");
  const clean = await answers("What rooms are free on 2027-03-20 for two guests?");
  assert.deepEqual(leaked(clean), [], "the same check passes on a result that holds none");
});
