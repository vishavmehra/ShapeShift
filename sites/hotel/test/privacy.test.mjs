// Security review S3-6, S3-8 and S3-9 (D-34, D-59): what the visitor is told about holds and about
// their name and email, and that the site keeps to it.
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { dialogContent } from "../js/assistant-review.js";
import { BASE, GUEST, STAY, approve, call, clock, gate, holdsAndBookings, readJson, readText, registry, resetTab } from "./site_harness.mjs";

const KEY = "seabreeze.draft.v1";
const stored = () => JSON.parse(sessionStorage.getItem(KEY));
/** The sentence every copy line about the draft has to say. */
const KEPT = /in this tab until you book, start again or your hold ends/;

test("the hold dialog says that an earlier hold is released (S3-6)", async () => {
  const site = await resetTab();
  const { sentence } = dialogContent(site, { action: "hold_room", origin: BASE, effect: "write", arguments: STAY });
  assert.match(sentence, /If you already hold a room, we release that hold\./);
  assert.match(sentence, /Nothing is charged\./);
});

test("the room page says it too, next to its Hold button (S3-6)", () => {
  assert.match(readJson("copy/en.json")["room.hold.note"].text, /Holding another room releases the one you held before\./);
});

test("holding another room does release the earlier hold and keeps the guest's details, as the words say (S3-6)", async () => {
  const actions = await registry();
  await resetTab();
  gate.askWrite = approve;
  const first = (await call(actions, "hold_room", STAY, approve)).result;
  sessionStorage.setItem(KEY, JSON.stringify({ ...stored(), ...GUEST }));
  const second = (await call(actions, "hold_room", { ...STAY, room: "seaview" }, approve)).result;
  const holds = JSON.parse(holdsAndBookings()).holds;
  assert.equal(holds[first.holdId].state, "released");
  assert.notEqual(holds[second.holdId].state, "released");
  assert.equal(stored().holdId, second.holdId);
  assert.equal(stored().guestName, GUEST.guestName);
});

test("name and email leave the draft when its hold ends, and the draft still names the ended hold (S3-8)", async () => {
  const actions = await registry();
  const site = await resetTab();
  gate.askWrite = approve;
  const hold = (await call(actions, "hold_room", STAY, approve)).result;
  sessionStorage.setItem(KEY, JSON.stringify({ ...stored(), ...GUEST }));
  clock.now += 5 * 60_000;
  assert.equal(site.draft.get().guestEmail, GUEST.guestEmail, "dropped while the hold still lasts");
  clock.now = Date.parse(hold.expiresAt);
  const after = site.draft.get();
  assert.equal(after.holdId, hold.holdId);
  assert.equal(after.guestName, undefined);
  assert.equal(after.guestEmail, undefined);
  const raw = sessionStorage.getItem(KEY);
  assert.ok(!raw.includes(GUEST.guestName) && !raw.includes(GUEST.guestEmail), "the stored draft still holds them");
});

test("a new hold after the old one ended does not carry the old guest's details over (S3-8)", async () => {
  const actions = await registry();
  await resetTab();
  gate.askWrite = approve;
  const hold = (await call(actions, "hold_room", STAY, approve)).result;
  sessionStorage.setItem(KEY, JSON.stringify({ ...stored(), ...GUEST }));
  clock.now = Date.parse(hold.expiresAt) + 1;
  await call(actions, "hold_room", { ...STAY, room: "seaview" }, approve);
  assert.equal(stored().guestName, undefined);
  assert.equal(stored().guestEmail, undefined);
});

test("the stored draft is cleaned when the hold ends, even if no page reads it (S3-8)", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setTimeout"] });
  const site = await resetTab();
  const expiresAt = new Date(clock.now + 10 * 60_000).toISOString();
  site.draft.set({ room: "garden", checkIn: STAY.checkIn, nights: 2, guests: 2, holdId: "H-1001", expiresAt, ...GUEST });
  assert.ok(sessionStorage.getItem(KEY).includes(GUEST.guestEmail));
  clock.now = Date.parse(expiresAt) + 1;
  mock.timers.tick(10 * 60_000 + 1000);
  assert.ok(!sessionStorage.getItem(KEY).includes(GUEST.guestEmail), "the timer did not drop the details");
});

test("the notices say what is kept and what the assistant is given (S3-8, S3-9, D-59)", () => {
  const copy = readJson("copy/en.json");
  const note = copy["assistant.note"].text;
  assert.match(note, /The assistant is not given your name or email\. Do not type them in this chat\./);
  assert.match(note, KEPT);
  assert.match(copy["book.privacy"].text, KEPT);
  assert.ok(readText("book.html").includes(copy["book.privacy"].text), "the details page does not show the notice");
  // D-59: no key of the visitor's own can be used (connect-src 'self'), so the note must not offer one.
  assert.doesNotMatch(note, /your own|\bkey\b|settings/i);
});

test("no assistant status asks the visitor for a key of their own (D-59)", () => {
  const copy = readJson("copy/en.json");
  assert.equal(copy["assistant.status.needsKey"].text, "The assistant is not available right now. You can still use the page directly.");
  for (const [key, entry] of Object.entries(copy)) {
    if (key.startsWith("assistant.")) assert.doesNotMatch(entry.text, /\bkey\b|AI model settings|provider/i, `${key} offers a key`);
  }
});
