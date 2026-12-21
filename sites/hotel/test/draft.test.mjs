// The review page's three states (e2e finding F4): no hold, a hold without the guest's details, ready.
// A hold whose details are missing must not say "No room is held", and must not offer "Choose a room
// again", which releases the hold (data-restart): it sends the visitor to the details page instead.
import assert from "node:assert/strict";
import test from "node:test";
import { reviewState } from "../js/draft.js";
import { readJson, readText } from "./site_harness.mjs";

const HOLD = { room: "garden", checkIn: "2027-02-10", nights: 2, guests: 2, holdId: "H-1001" };

test("reviewState tells no hold, a hold without details, and ready apart", () => {
  assert.equal(reviewState(null), "missing");
  assert.equal(reviewState({}), "missing");
  assert.equal(reviewState({ guestName: "Asha Verma", guestEmail: "asha@example.com" }), "missing");
  assert.equal(reviewState(HOLD), "details");
  assert.equal(reviewState({ ...HOLD, guestName: "Asha Verma" }), "details");
  assert.equal(reviewState({ ...HOLD, guestEmail: "asha@example.com" }), "details");
  assert.equal(reviewState({ ...HOLD, guestName: "Asha Verma", guestEmail: "asha@example.com" }), "ready");
});

test("review.html has a block for a hold without details that links to the details page and keeps the hold", () => {
  const copy = readJson("copy/en.json");
  const html = readText("review.html");
  const block = html.match(/<div id="review-details" hidden>([\s\S]*?)<\/div>/)?.[1];
  assert.ok(block, "review.html has no #review-details block");
  assert.ok(block.includes(copy["error.details.missing"].text));
  assert.match(block, /<a class="btn" href="book\.html">/);
  assert.ok(block.includes(copy["book.details.go"].text));
  assert.doesNotMatch(block, /data-restart/, "the link would release the hold");
  // The no-hold block keeps its words.
  assert.ok(html.match(/<div id="review-missing" hidden>([\s\S]*?)<\/div>/)?.[1].includes(copy["error.hold.missing"].text));
  assert.ok(!copy["error.details.missing"].text.includes("No room is held"));
});

test("js/review.js picks the block from reviewState", () => {
  const code = readText("js/review.js");
  assert.match(code, /reviewState\(draft\)/);
  assert.match(code, /#review-details/);
});

test("the details page's privacy note comes before the fields and describes the first one (a11y review 2)", () => {
  const html = readText("book.html");
  const note = html.indexOf('id="book-privacy"');
  assert.ok(note > 0 && note < html.indexOf('id="guestName"'), "the note is after the fields");
  assert.match(html, /<input id="guestName"[^>]*aria-describedby="book-privacy">/);
  assert.match(html, /<input id="guestEmail"[^>]*aria-describedby="guestEmail-hint">/);
  assert.equal((html.match(/book-privacy/g) ?? []).length, 2, "the note is shown once");
});
