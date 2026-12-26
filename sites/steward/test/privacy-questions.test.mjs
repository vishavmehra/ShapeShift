// T-127: the open privacy questions of docs/privacy.md (the PQ table) that code can answer, named so a reader of the
// test list finds them. PQ-2a (the partner popup has no `noopener`, so the partner page gets `window.opener`) is a
// security-review question, not a Steward check: it is named in packages/core/test/ports/window-port.test.ts, which
// pins today's behaviour (the runtime keeps the handle, and only a listed origin is ever opened).
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { call, loadSite, registry, siteDir } from "./harness.mjs";

test("PQ-3: nothing is shared with a listed site until the visitor chooses, and choosing 'none' stops it again", async () => {
  // The default after testing (H5) is still the visitor's and the owner's to decide (open to 2027-01-08); this pins what is built.
  const site = await loadSite();
  assert.equal(site.prefs.get(), "none", "empty storage is no choice");
  assert.equal(site.prefs.tag(), "", "so no label is made");
  const actions = await registry();
  const task = "Is a room free for 2 guests next week?";
  assert.equal((await call(actions, "prepare_request", { task })).result.request, task, "the request is the plain words and nothing else");

  site.prefs.set("lean");
  assert.match((await call(actions, "prepare_request", { task })).result.request, /^\[preset: lean, [a-z]{2}-[A-Z]{2}\] /);
  site.prefs.set("none");
  assert.equal((await call(actions, "prepare_request", { task })).result.request, task, "switched off again: nothing leaves");
});

const SITES_DIR = join(siteDir, "..");
const hocons = ["hotel", "taxi", "steward"].flatMap((site) =>
  readdirSync(join(SITES_DIR, site)).filter((name) => name.endsWith(".hocon")).map((name) => join(SITES_DIR, site, name)));

test("PQ-4: no site's agent network passes a personal key downstream, or the two keys the runtime forwards to other origins", () => {
  assert.equal(hocons.length, 3, "one network per site");
  for (const file of hocons) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /http_headers|backend_token/, `${file} names a reserved key`);
    // Any sly_data list must hold no personal key (privacy.md 10I.1). Today none exists at all; if one is added this is the check it meets.
    for (const [list] of text.matchAll(/sly_data[^\n]*(?:\n\s+[^\n}]*){0,6}/g)) {
      assert.doesNotMatch(list, /name|email|phone|arrival|guest|card|address/i, `${file}: a sly_data rule names a personal key`);
    }
  }
});

test("PQ-4: no site action reads or writes http_headers or backend_token", () => {
  for (const site of ["hotel", "taxi", "steward"]) {
    const file = join(SITES_DIR, site, "site-actions.js");
    assert.ok(existsSync(file), `${site} has its actions file`);
    assert.doesNotMatch(readFileSync(file, "utf8"), /http_headers|backend_token/, `${site} site-actions.js names a reserved key`);
  }
});
