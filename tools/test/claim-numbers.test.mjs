// tools/lib/claim-numbers.mjs reads each number a public text states about the code back from the code. These tests check the check:
// a wrong figure is flagged, a right one passes, a text that states none gives no rows, and a word or a digit both count.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { CLAIM_ROW_IDS, claimNumbers, toNumber } from '../lib/claim-numbers.mjs';

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const dir = join(repo, '.cache', 'claim-numbers-test');
mkdirSync(dir, { recursive: true });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const put = (name, text) => {
  writeFileSync(join(dir, name), text);
  return `.cache/claim-numbers-test/${name}`;
};

// One sentence per row, in the words the README and the Devpost text use. `n` fills the figure each time.
const sentences = (f) =>
  [
    `The policy allows connections to ${f.providers} provider addresses.`,
    `${f.invariants} compiler invariants are checked.`,
    `The runtime copies keys into a cookie for ${f.days} days.`,
    `One cookie, \`ss_sid\`, limits overuse. It ends after a ${f.day}.`,
    `The runtime stays at the pinned commit (\`${f.pin}\`).`,
    `The hotel on http://localhost:${f.port} runs the mock.`,
    `Screenshots are taken at ${f.sizes[0]} by ${f.sizes[1]} and at ${f.sizes[2]} by ${f.sizes[3]}.`,
    `The demo hotel (Seabreeze Hotel, ${f.hotel} typed actions) and the demo taxi (Harbour Taxis, ${f.taxi} typed actions).`,
    `The tests run in ${f.engines} browser engines.`,
    `${f.agents} agents walk the screens of the hotel.`,
  ].join('\n');

describe('toNumber', () => {
  it('reads number words in any case, and digits', () => {
    expect([toNumber('seven'), toNumber('Eight'), toNumber('12'), toNumber('twelve')]).toEqual([7, 8, 12, 12]);
  });
  it('gives NaN for anything else, so a row fails instead of passing by accident', () => {
    expect(toNumber('the')).toBeNaN();
  });
});

describe('claimNumbers', () => {
  it('flags every figure that disagrees with the code', async () => {
    const wrong = put('wrong.txt', sentences({ providers: 99, invariants: 99, days: 7, day: 'week', pin: 'deadbee', port: 1234, sizes: [1, 2, 3, 4], hotel: 99, taxi: 99, engines: 99, agents: 99 }));
    const rows = await claimNumbers(repo, [wrong]);
    const flagged = rows.filter((r) => !r.ok).map((r) => r.id);
    for (const id of CLAIM_ROW_IDS.filter((i) => i !== 'session-cookie-one-day')) expect(flagged, id).toContain(id);
  });

  it('passes a figure that matches, when it is written as a word or as digits', async () => {
    // Take the truth from the first (wrong) run, write it back in, and every row must pass.
    const probe = await claimNumbers(repo, [put('probe.txt', sentences({ providers: 99, invariants: 99, days: 99, day: 'day', pin: 'abcdef0', port: 1234, sizes: [1, 2, 3, 4], hotel: 99, taxi: 99, engines: 99, agents: 99 }))]);
    const t = Object.fromEntries(probe.map((r) => [r.id, r.truth]));
    const good = put('good.txt', sentences({ providers: t['provider-addresses'], invariants: t.invariants, days: t['cookie-days-local'], day: 'day', pin: t['runtime-pin'], port: t['dev-port'], sizes: t['screenshot-sizes'], hotel: t['hotel-actions'], taxi: t['taxi-actions'], engines: t['browser-engines'], agents: t['regression-agents'] }));
    const rows = await claimNumbers(repo, [good]);
    expect(rows.map((r) => r.id).sort()).toEqual([...CLAIM_ROW_IDS].sort());
    expect(rows.filter((r) => !r.ok)).toEqual([]);
  });

  it('reads "ends after a day" as one day, which is what the proxy sets (86 400 seconds)', async () => {
    const rows = await claimNumbers(repo, [put('day.txt', 'One cookie, `ss_sid`, limits overuse. It ends after a day.')]);
    expect(rows).toHaveLength(1);
    expect(rows[0].ok).toBe(true);
  });

  it('gives no rows for a text that states none of the figures', async () => {
    expect(await claimNumbers(repo, [put('none.txt', 'Nothing here is about the code. It is a short sentence.')])).toEqual([]);
  });

  it('does not take "the compiler\'s invariants" for a number', async () => {
    expect(await claimNumbers(repo, [put('apos.txt', "Property tests cover the compiler's invariants.")])).toEqual([]);
  });
});
