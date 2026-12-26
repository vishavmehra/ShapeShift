// The hold's clock on the details and review pages (decision D-83, a11y review 2: WCAG 2.2.1 Timing Adjustable):
// a warning at holdWarnSeconds, "More time", and an announced end. One shared module serves both pages. The
// browser side, with a faked clock in three engines, is tests/e2e/hotel-hold-watch.spec.ts.
// The harness comes first: it sets the page's globals.
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { STAY, approve, call, clock, gate, readJson, readText, registry, resetTab } from "./site_harness.mjs";
import { StubDocument } from "./stub_document.mjs";
import { pageSync } from "../js/page-sync.js";
import { watchHold } from "../js/hold-watch.js";

const copy = readJson("copy/en.json");
const page = (name) => readText(name);

test("one shared module serves both pages; neither page keeps a copy of the watcher", () => {
  for (const script of ["js/book.js", "js/review.js"]) {
    const source = readText(script);
    assert.match(source, /import \{ watchHold \} from "\.\/hold-watch\.js";/, script);
    assert.doesNotMatch(source, /function watchHold/, `${script} still has its own`);
    assert.match(source, /watchHold\(/, script);
  }
});

test("both pages carry the same hold block: the time, an assertive status, More time and the way out", () => {
  for (const file of ["book.html", "review.html"]) {
    const html = page(file);
    assert.match(html, /<p id="hold-until" tabindex="-1"><\/p>/, `${file}: the time takes focus after More time`);
    assert.match(html, /<div id="hold-status" role="alert"><\/div>/, `${file}: the warning is assertive (accessibility.md 4)`);
    assert.ok(html.includes(`id="hold-more" type="button" hidden>${copy["hold.more"].text}</button>`), `${file}: More time`);
    assert.match(html, /<p id="hold-again" hidden><a class="btn" id="hold-again-link" href="rooms\.html" data-restart>/, `${file}: the way out`);
    assert.ok(html.indexOf('id="hold-status"') < html.indexOf('id="hold-more"'), `${file}: the status comes before its button`);
  }
});

test("the warning says how many minutes and how to keep the room, and takes its number from the data", () => {
  const warning = copy["hold.warning"];
  assert.deepEqual(warning.params, ["minutes"]);
  assert.match(warning.text, /⟦N1⟧ more minutes\. Choose More time to keep it\.$/);
  assert.ok(warning.text.includes(copy["hold.more"].text), "the sentence names the button it points to");
  assert.match(copy["hold.warning.one"].text, /⟦N1⟧ more minute\. Choose More time to keep it\.$/);
  assert.doesNotMatch(warning.text.replace(/⟦[A-Z]\d+⟧/g, ""), /\d/, "the number is a parameter, not typed in");
});

// The watcher with the page's elements ------------------------------------------------------------------------

/** The hold block as the pages have it: More time and the way out start hidden. */
function block() {
  const doc = new StubDocument(null);
  const els = Object.fromEntries(["until", "status", "more", "again", "again-link"].map((name) => [name, doc.querySelector(`#hold-${name}`)]));
  els.more.hidden = true;
  els.again.hidden = true;
  globalThis.document = doc;
  return { doc, ...els, out: els["again-link"] };
}

async function startedHold() {
  const site = await resetTab();
  const actions = await registry();
  gate.askWrite = approve;
  await call(actions, "hold_room", STAY);
  return { site, held: site.draft.get() };
}
const later = (ms) => {
  clock.now += ms;
  mock.timers.tick(1000);
};

test("warns once at holdWarnSeconds, extends on More time with focus kept, warns again, and announces the end", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setInterval"] });
  const { site, held } = await startedHold();
  const { doc, until, status, more, again, out } = block();
  const expires = Date.parse(held.expiresAt);
  const warnMs = site.hotel.holdWarnSeconds * 1000;
  watchHold(site, held, pageSync(site));
  assert.match(until.textContent, /^Held until \d\d:\d\d \(hotel time\)\.$/);
  const firstUntil = until.textContent;
  assert.equal(status.textContent, "");
  assert.equal(more.hidden, true);

  clock.now = expires - warnMs - 1000;
  later(0);
  assert.equal(status.textContent, "", "before the warning time");
  assert.equal(more.hidden, true);

  clock.now = expires - warnMs;
  later(0);
  assert.equal(status.textContent, "Your room is held for 2 more minutes. Choose More time to keep it.");
  assert.equal(more.hidden, false);

  status.textContent = "marker";
  later(1000);
  later(1000);
  assert.equal(status.textContent, "marker", "the warning is made once, so it is announced once");

  // More time: focus moves to the new time BEFORE the button is hidden, so it never falls to the body.
  doc.activeElement = more;
  const order = [];
  until.focus = () => order.push({ focused: "until", moreHiddenThen: more.hidden });
  more.dispatch("click");
  assert.deepEqual(order, [{ focused: "until", moreHiddenThen: false }]);
  assert.equal(more.hidden, true);
  assert.equal(status.textContent, "", "the old warning is cleared so the next one is announced");
  assert.notEqual(until.textContent, firstUntil);
  assert.match(until.textContent, /^Held until \d\d:\d\d \(hotel time\)\.$/);
  assert.equal(site.draft.get().expiresAt, new Date(clock.now + site.hotel.holdMinutes * 60000).toISOString(), "the draft follows the extension");

  // The new hold warns again at its own warning time.
  const extended = Date.parse(site.draft.get().expiresAt);
  clock.now = extended - warnMs;
  later(0);
  assert.equal(status.textContent, "Your room is held for 2 more minutes. Choose More time to keep it.");
  assert.equal(more.hidden, false);

  // The end is announced, and focus on the hidden button goes to the way out.
  doc.activeElement = more;
  const where = [];
  out.focus = () => where.push({ againHiddenThen: again.hidden, moreHiddenThen: more.hidden });
  clock.now = extended + 1;
  later(0);
  assert.equal(status.textContent, "Your hold on this room has ended.");
  assert.equal(more.hidden, true);
  assert.equal(again.hidden, false);
  assert.deepEqual(where, [{ againHiddenThen: false, moreHiddenThen: false }]);
});

test("a hold that has already ended when the page opens says so at once and offers the way out", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setInterval"] });
  const { site, held } = await startedHold();
  const { status, more, again } = block();
  clock.now = Date.parse(held.expiresAt) + 1000;
  watchHold(site, held, pageSync(site));
  assert.equal(status.textContent, "Your hold on this room has ended.");
  assert.equal(again.hidden, false);
  assert.equal(more.hidden, true);
});

test("one minute left says minute, not minutes", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setInterval"] });
  const { site, held } = await startedHold();
  const { status } = block();
  site.hotel.holdWarnSeconds = 60;
  watchHold(site, held, pageSync(site));
  clock.now = Date.parse(held.expiresAt) - 60000;
  later(0);
  assert.equal(status.textContent, "Your room is held for 1 more minute. Choose More time to keep it.");
});

test("More time on a hold that is already gone takes the same end path as the clock: message, way out, focus handed over (a11y S3)", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setInterval"] });
  const { site, held } = await startedHold();
  const { doc, status, more, again, out } = block();
  watchHold(site, held, pageSync(site));
  clock.now = Date.parse(held.expiresAt) - site.hotel.holdWarnSeconds * 1000;
  later(0);
  assert.equal(more.hidden, false);
  // D-108: the page's own button calls extend_hold with no dialog in between; the click is the consent.
  site.actions.extend_hold = () => { throw new Error("HOLD_ENDED"); };
  doc.activeElement = more;
  const where = [];
  out.focus = () => where.push({ againHiddenThen: again.hidden });
  more.dispatch("click");
  assert.equal(status.textContent, "Your hold on this room has ended.");
  assert.equal(again.hidden, false);
  assert.equal(more.hidden, true, "a button that cannot work is not left on the page");
  assert.deepEqual(where, [{ againHiddenThen: false }], "focus went to the way out before the button went");
});

test("coming back to a tab re-reads the clock at once, so a late timer does not hide the end (a11y S3)", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setInterval"] });
  const { site, held } = await startedHold();
  const { doc, status, again } = block();
  doc.visibilityState = "visible";
  watchHold(site, held, pageSync(site));
  clock.now = Date.parse(held.expiresAt) + 1;
  assert.equal(status.textContent, "", "no timer has fired yet");
  doc.body.dispatch("visibilitychange");
  assert.equal(status.textContent, "Your hold on this room has ended.");
  assert.equal(again.hidden, false);
});
