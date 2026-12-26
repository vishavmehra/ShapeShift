// T-664: niche selection with the REAL files. The glue tests (shaped.test.mjs) give startSite a fake core; this one loads the engine
// bundle the site serves (shapeshift/shapeshift.js) and the searched layouts it ships (attest/build.json, attest/plans.json) and checks
// what the shell will ask: a label `<class>/b<bin>@<W>x<H>` for each step. If the files and the bundle drift apart (a catalog change
// without `shapeshift build`), loadShipped gives null and every screen is solved live without a word, so this is where it shows.
// In test/built/: it needs the build output, so CI runs it after `npm run sites:build` (npm run test:sites:built), not with test:sites:ci.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../../", import.meta.url));
const json = (path) => JSON.parse(readFileSync(`${dir}${path}`, "utf8"));
const WINDOWS = ["390x844", "1440x900"]; // the two windows the build searches (exact-window lookup, NEW-29)
const MODES = ["lean", "large-simple", "one-step"];

// The bundle defines custom elements on load; Node has none, so give it two inert ones.
globalThis.HTMLElement ??= class {};
globalThis.customElements ??= { define() {}, get() {} };
const core = await import(new URL("../../shapeshift/shapeshift.js", import.meta.url).href);
const build = json("attest/build.json");
const catalogSchema = json("shapeshift/catalog.schema.json");
const load = (schema = catalogSchema) => core.loadShipped({ readJson: async (name) => json(`attest/${name}`), catalogSchema: schema });

test("the shipped files load into the bundle the site serves (same catalog hash)", async () => {
  assert.ok(build.plans.length > 0);
  assert.notEqual(await load(), null, "null would mean every screen is solved live");
});

test("every layout the build lists is found again by its own step and label, with all its pages", async () => {
  const shipped = await load();
  let checked = 0;
  for (const entry of build.plans) {
    for (const label of entry.for) {
      const pages = shipped.pick(entry.step, label);
      assert.ok(pages !== undefined && pages.length === (entry.page?.count ?? 1), `${entry.step} ${label}`);
      checked += 1;
    }
  }
  assert.ok(checked >= build.plans.length);
});

// Not every step has a layout for every class: a step that a run merges into one screen (the hotel's lean dates, nights and guests) is
// solved live by design (shell/screens.ts: a plain screen only). So the claim is per class: each preset's class is shipped, at both windows.
test("each preset's structural class has shipped layouts at both windows", async () => {
  const shipped = await load();
  const steps = [...new Set(build.plans.map((entry) => entry.step))];
  for (const mode of MODES) {
    const { classId } = core.deriveFor(mode, {}, "en");
    for (const window of WINDOWS) {
      const hits = steps.filter((step) => [1, 2, 3, 4, 5, 6].some((bin) => shipped.pick(step, `${classId}/b${bin}@${window}`) !== undefined));
      assert.ok(hits.length > 0, `${mode} (${classId}) @${window}`);
    }
  }
});

test("a label the build never searched, and a catalog that is not this one, pick nothing (the shell then solves live)", async () => {
  const shipped = await load();
  assert.equal(shipped.pick(build.plans[0].step, "C1/b9@1x1"), undefined);
  assert.equal(shipped.pick("no_such_step", build.plans[0].for[0]), undefined);
  assert.equal(await load({ ...catalogSchema, title: "another catalog" }), null);
});
