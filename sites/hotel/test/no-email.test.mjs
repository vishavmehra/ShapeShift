// T-730 (A-141): the demonstration backends never send mail, and every address in the hotel's and the taxi's files is on
// example.com, which is reserved for documentation (RFC 2606), so no real inbox can receive anything.
// content.md 11E: the fictional guest is Asha Verma, asha@example.com.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const sites = fileURLToPath(new URL("../../", import.meta.url));
const SKIP = new Set(["runtime", "shapeshift", "licenses", "models", "node_modules"]);
function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) yield* files(join(dir, entry.name));
    } else if (/\.(html|js|mjs|json|txt|hocon)$/.test(entry.name)) yield join(dir, entry.name);
  }
}

const MAIL = /nodemailer|\bsmtp\b|sendmail|sendgrid|mailgun|postmark|mailtrap|\bses\b|mailto:/i;
const ADDRESS = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;

for (const site of ["hotel", "taxi"]) {
  test(`${site}: no source file sends or links mail`, () => {
    const found = [];
    for (const file of files(join(sites, site))) {
      if (file.startsWith(join(sites, site, "test"))) continue; // tests may name a mail library to assert it is absent
      if (MAIL.test(readFileSync(file, "utf8"))) found.push(file.slice(sites.length));
    }
    assert.deepEqual(found, []);
  });

  test(`${site}: every address in any file, tests included, is on example.com`, () => {
    const found = [];
    for (const file of files(join(sites, site))) {
      for (const [, domain] of readFileSync(file, "utf8").matchAll(ADDRESS)) {
        if (domain !== "example.com") found.push(`${file.slice(sites.length)}: ${domain}`);
      }
    }
    assert.deepEqual(found, []);
  });
}
