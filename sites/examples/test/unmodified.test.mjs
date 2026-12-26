// The example sites are unmodified copies of the spec's (T-744): every file has the SHA-256 in MANIFEST.json, and no file is added or removed.
// `node sites/examples/test/unmodified.test.mjs --write` rewrites the manifest after a deliberate re-copy from a new pin.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITES = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.endsWith("_agentified")).map((e) => e.name);

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const hashes = () =>
  Object.fromEntries(
    SITES.flatMap((name) => walk(join(root, name)))
      .map((file) => [relative(root, file).replaceAll("\\", "/"), createHash("sha256").update(readFileSync(file)).digest("hex")])
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

if (process.argv.includes("--write")) {
  writeFileSync(join(root, "MANIFEST.json"), `${JSON.stringify({ commit: "59efd7299d35fc4b49153d3c8436178a2c523254", files: hashes() }, null, 1)}\n`);
} else {
  test("the three example sites match the manifest byte for byte", () => {
    const manifest = JSON.parse(readFileSync(join(root, "MANIFEST.json"), "utf8"));
    assert.equal(SITES.length, 3);
    assert.deepEqual(hashes(), manifest.files);
  });
  test("the manifest names the commit the runtime is pinned to", () => {
    const pin = JSON.parse(readFileSync(join(root, "../../tools/runtime-integrity.json"), "utf8")).commit;
    assert.equal(JSON.parse(readFileSync(join(root, "MANIFEST.json"), "utf8")).commit, pin);
  });
}
