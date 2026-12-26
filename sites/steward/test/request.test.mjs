// T-096: what may leave this page in a request to a listed site (js/request.js). Property tests: plain words always go
// out, with exactly the visitor's label in front; each kind of personal detail is always refused; and whatever
// prepareRequest lets through, the check at the consent card (vetOutgoing) lets through too.
// The Steward does not use core's vetRequest (B-015): this is its own, coarser check, so it has its own properties.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { prepareRequest, vetOutgoing } from "../js/request.js";

const TAG = "[preset: lean, en-IN] ";
const MAX = 140;
const chars = (set, minLength, maxLength) => fc.array(fc.constantFrom(...set), { minLength, maxLength }).map((a) => a.join(""));
const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];
const UPPER = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const DIGIT = [..."0123456789"];
const word = chars(LOWER, 1, 10);
const plain = fc.array(word, { minLength: 1, maxLength: 3 }).map((words) => words.join(" "));
const tags = fc.constantFrom("", TAG);
const runs = { numRuns: 200 };

test("plain words go out with exactly the visitor's label in front, and pass the card's check", () => {
  fc.assert(
    fc.property(fc.array(word, { minLength: 1, maxLength: 8 }), tags, (words, tag) => {
      const task = `  ${words.join("  ")}\n`; // spare spaces and a line break are tidied, not refused
      const sent = prepareRequest(task, { tag, maxChars: MAX });
      assert.equal(sent.ok, true);
      assert.equal(sent.request, `${tag}${words.join(" ")}`);
      assert.equal(vetOutgoing(sent.request, { tag, maxChars: MAX }).ok, true);
    }),
    runs,
  );
});

test("whatever prepareRequest lets through, vetOutgoing lets through", () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 200 }), tags, (task, tag) => {
      const sent = prepareRequest(task, { tag, maxChars: MAX });
      if (sent.ok) assert.equal(vetOutgoing(sent.request, { tag, maxChars: MAX }).ok, true);
    }),
    { numRuns: 500 },
  );
});

const hazards = {
  email: [fc.tuple(word, word).map(([a, b]) => `${a}@${b}.com`), "personal"],
  "a long number": [chars(DIGIT, 6, 12), "personal"],
  "a booking code": [fc.tuple(chars(UPPER, 2, 5), chars([...UPPER, ...DIGIT], 3, 8)).map(([a, b]) => `${a}-${b}`), "personal"],
  "square brackets": [fc.tuple(word, fc.constantFrom("[", "]")).map(([a, b]) => `${a}${b}`), "brackets"],
};
for (const [name, [hazard, code]] of Object.entries(hazards)) {
  test(`${name} anywhere in a request is always refused, before it is sent and at the card`, () => {
    fc.assert(
      fc.property(plain, hazard, plain, tags, (before, bad, after, tag) => {
        const task = `${before} ${bad} ${after}`;
        const refused = prepareRequest(task, { tag, maxChars: MAX });
        assert.deepEqual([refused.ok, refused.code], [false, code]);
        assert.equal(vetOutgoing(`${tag}${task}`, { tag, maxChars: MAX }).ok, false);
      }),
      runs,
    );
  });
}

test("an ISO date is not a personal number", () => {
  assert.equal(prepareRequest("a room on 2026-12-24 please", { tag: TAG, maxChars: MAX }).ok, true);
});

test("a request at the card without the current label, with another label, or too long is refused", () => {
  fc.assert(
    fc.property(plain, (words) => {
      assert.equal(vetOutgoing(words, { tag: TAG, maxChars: MAX }).code, "tag");
      assert.equal(vetOutgoing(`[preset: one-step, en-IN] ${words}`, { tag: TAG, maxChars: MAX }).code, "tag");
      assert.equal(vetOutgoing(`${TAG}${words}`, { tag: TAG, maxChars: TAG.length }).code, "length");
    }),
    runs,
  );
});
