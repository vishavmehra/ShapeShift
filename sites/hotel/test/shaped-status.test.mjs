// A fail-open is announced once. The core shell writes status.fail_open to its own alert region; the chooser's status line
// (#shaped-status, role="status") must not say a second thing, or a screen reader speaks two messages. It must also not
// keep "Starting your booking steps." behind the shell's message.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chooserStatus } from "../js/shaped-status.js";
import { readJson } from "./site_harness.mjs";

const copy = readJson("copy/en.json");
const core = JSON.parse(readFileSync(new URL("../../../packages/core/src/copy/en.json", import.meta.url), "utf8"));
const site = { t: (key) => copy[key].text };
const region = () => ({ textContent: "", dataset: { unavailable: copy["shaped.status.unavailable"].text } });

test("fail-open shows exactly one message: the shell's, and the chooser line is empty", () => {
  const line = region();
  const alert = region(); // the shell's alert region
  const status = chooserStatus(line, site);
  status.starting();
  assert.equal(line.textContent, "Starting your booking steps.");
  alert.textContent = core["status.fail_open"].text; // what the shell writes on a fail-open
  status.failedOpen();
  const spoken = [line, alert].map((r) => r.textContent).filter((text) => text !== "");
  assert.deepEqual(spoken, [core["status.fail_open"].text]);
});

test("the host has no fail-open wording of its own: no key, no use", () => {
  assert.equal(Object.keys(copy).filter((key) => key.startsWith("shaped.status.failed")).length, 0);
  assert.doesNotMatch(readFileSync(new URL("../js/shaped.js", import.meta.url), "utf8"), /shaped\.status\.failed/);
});

test("a start that succeeds clears the line, and a start that cannot begin says so once", () => {
  const line = region();
  const status = chooserStatus(line, site);
  status.starting();
  status.started();
  assert.equal(line.textContent, "");
  status.unavailable();
  assert.equal(line.textContent, copy["shaped.status.unavailable"].text);
});
