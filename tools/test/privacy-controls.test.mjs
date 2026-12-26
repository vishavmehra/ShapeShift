// The lightweight privacy impact assessment (docs/privacy.md 10B, which is not published) lists ten risks, R1 to R10, each with a control.
// A control nobody can find in the repository is a promise, so each risk below names the files and the text that make its control real,
// and the test fails the day one disappears. It reads source text only. R8 (people who take part in a testing session) is a process,
// not code: it is listed as manual, so it cannot be forgotten, and it asserts nothing about the repository.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const read = (path) => readFileSync(join(repo, path), 'utf8');

/** [file, pattern]: the file exists and its text matches. */
const CONTROLS = [
  { risk: 'R1', control: 'a peer sees one of three coarse labels, many presets share a label, "tell sites nothing" is a choice, and the consent card says the peer receives exactly the text shown, with a way to decline', evidence: [['packages/core/src/steward/tag.ts', /def\.family/], ['sites/steward/copy/en.json', /"prefs\.none\.label"/], ['packages/core/src/copy/en.json', /receive exactly this text from you/], ['packages/core/src/copy/en.json', /"consent\.decline"/]] },
  { risk: 'R2', control: 'a notice says a typed question goes to an AI service and that the providers\' own terms apply; we keep nothing', evidence: [['README.md', /We do not keep what you type/], ['sites/hotel/copy/public.en.json', /"privacy\.ai\.5"/], ['sites/steward/copy/en.json', /"privacy\.ask\.text"/]] },
  { risk: 'R3', control: 'owners are told not to read ss-* storage; the owner report says it too', evidence: [['README.md', /Do not read `ss-\*` storage/], ['packages/cli/src/report-copy.ts', /report\.owner\.storage/]] },
  { risk: 'R4', control: 'a memory-only choice and a "Forget me" action exist', evidence: [['packages/core/src/copy/en.json', /"prefs\.forget"/], ['packages/core/src/copy/en.json', /"prefs\.memory\.label"/], ['packages/core/src/profile/store.ts', /'device' \| 'memory'/]] },
  { risk: 'R5', control: 'privacy tests drive every port with sentinel values, a browser spec checks storage, and static guards run in npm run check', evidence: [['packages/core/test/obs/privacy.test.ts', /SECRETS/], ['tests/e2e/privacy.spec.ts', /./], ['tools/check-core-surface.mjs', /./], ['package.json', /"check:static"/]] },
  { risk: 'R6', control: 'only a minimal turn context is built (tested), and the notice tells visitors to share no personal details', evidence: [['packages/core/test/ports/turn-context.test.ts', /./], ['README.md', /Treat anything you type in the chat as shared with these companies/]] },
  { risk: 'R7', control: 'the visitor code is a signed id that lives one day, and no IP address is kept', evidence: [['packages/proxy/src/config.ts', /sidTtlS: 86_400/], ['packages/proxy/src/session.ts', /hmac/], ['README.md', /It does not keep your IP address/]] },
  { risk: 'R8', control: 'testing participants are known by codes only, in private storage, deleted on a date (docs/user-testing.md 7O)', manual: true },
  { risk: 'R9', control: 'speech is recognised on the device only: processLocally is set, and a source guard fails the build otherwise', evidence: [['packages/core/src/input/voice/web-speech.ts', /processLocally/], ['packages/core/test/input/voice/recognizer-guard.test.ts', /processLocally/]] },
  { risk: 'R10', control: 'the locale in the label is coarse (one default locale, the same toggle)', evidence: [['packages/core/src/steward/presets.ts', /SITE_DEFAULT_LOCALE/], ['sites/steward/copy/en.json', /"prefs\.none\.label"/]] },
];

describe('the privacy risks R1 to R10 each have a control that exists', () => {
  it('lists R1 to R10 once each, so a new risk cannot be skipped', () => {
    expect(CONTROLS.map((c) => c.risk)).toEqual(Array.from({ length: 10 }, (_, i) => `R${i + 1}`));
  });

  for (const c of CONTROLS.filter((x) => !x.manual)) {
    it(`${c.risk}: ${c.control}`, () => {
      for (const [file, pattern] of c.evidence) {
        expect(existsSync(join(repo, file)), `${c.risk}: ${file} is missing`).toBe(true);
        expect(read(file), `${c.risk}: ${file} no longer has ${pattern}`).toMatch(pattern);
      }
    });
  }

  it('R8 is a process the repository cannot show, and says so', () => {
    expect(CONTROLS.filter((c) => c.manual).map((c) => c.risk)).toEqual(['R8']);
  });

  it('R1: more presets than labels, and exactly three labels leave the device', () => {
    const rows = [...read('packages/core/src/steward/presets.ts').matchAll(/^ {2}'([a-z-]+)': \{ c: '\w+', f: '([a-z-]+)'/gm)];
    expect(rows.length).toBeGreaterThan(3);
    expect(new Set(rows.map((m) => m[2]))).toEqual(new Set(['lean', 'large-simple', 'one-step']));
  });
});

// Site-mode owner obligations (docs/privacy.md 10E): the README and the owner report carry the same four, each in its own words.
describe('the four obligations of a site owner are in the README and in the owner report', () => {
  const OBLIGATIONS = [
    ['not reading ss-* storage', /Do not read `ss-\*` storage/, /Do not read the ss-\* items/],
    ['no analytics that capture SHAPESHIFT events', /Do not add analytics that capture SHAPESHIFT events/, /Do not add analytics that capture SHAPESHIFT events/],
    ['a mention in the privacy notice', /Mention SHAPESHIFT in your privacy notice/, /Mention SHAPESHIFT in your privacy notice/],
    ['original pages kept accessible', /Keep your original pages accessible/, /Keep your original pages accessible/],
  ];
  const readme = read('README.md');
  const report = read('packages/cli/src/report-copy.ts');
  const built = read('sites/hotel/attest/report/index.html');
  for (const [name, inReadme, inReport] of OBLIGATIONS) {
    it(`${name}`, () => {
      expect(readme).toMatch(inReadme);
      expect(report).toMatch(inReport);
      expect(built, 'the built owner report is out of date: run shapeshift report').toMatch(inReport);
    });
  }
});
