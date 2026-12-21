// R1: sites/taxi/runtime is the pinned upstream runtime, byte for byte. tools/check-runtime-integrity.mjs
// is the gate (it hashes every sites/*/runtime against tools/runtime-integrity.json); this test runs it,
// and also compares the files with the hotel's copy, so a drift shows in this site's own test run.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const siteDir = fileURLToPath(new URL("../", import.meta.url));
const root = join(siteDir, "../..");
const hashes = (dir) =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const full = join(entry.parentPath ?? entry.path, entry.name);
        return [full.slice(dir.length).replaceAll("\\", "/"), createHash("sha256").update(readFileSync(full)).digest("hex")];
      }),
  );

test("the runtime integrity gate passes for every vendored runtime, this site's included", () => {
  const out = execFileSync(process.execPath, [join(root, "tools/check-runtime-integrity.mjs")], { encoding: "utf8" });
  assert.match(out, /^OK/);
});

test("this site's runtime has the same files and hashes as the hotel's", () => {
  const taxi = hashes(join(siteDir, "runtime"));
  const hotel = hashes(join(root, "sites/hotel/runtime"));
  assert.ok(Object.keys(taxi).length > 30);
  assert.deepEqual(taxi, hotel);
});

test("site code imports the runtime only where the seams are (js/assistant.js)", () => {
  const importers = [];
  for (const dir of ["js", "backend", "src", "bridge", "."]) {
    for (const entry of readdirSync(join(siteDir, dir), { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(js|mjs)$/.test(entry.name)) continue;
      const file = join(dir, entry.name).replaceAll("\\", "/");
      if (/(\.\.?\/)+runtime\//.test(readFileSync(join(siteDir, file), "utf8"))) importers.push(file);
    }
  }
  assert.deepEqual(importers.sort(), ["js/assistant.js"]);
});
