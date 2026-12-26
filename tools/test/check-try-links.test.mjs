// tools/check-try-links.mjs (T-316, submission section 2 and 6C, D-94): the order of the "Try it" addresses is part of the submission,
// because the Stage 1 check reads the FIRST site address on the entry. README leads with the listing, the Devpost text with the hotel.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { addressesIn, orderProblems, tryItSection } from '../check-try-links.mjs';

const LISTING = 'https://shapeshift-listing.vercel.app';
const HOTEL = 'https://shapeshift-hotel.pages.dev';
const TAXI = 'https://shapeshift-taxi.pages.dev';
const readme = (...urls) => `# X\n\n## Try it\n\n${urls.map((u) => `| site | \`${u}\` |`).join('\n')}\n\n## Next\n\nhttps://shapeshift-steward.pages.dev\n`;
const devpost = (...urls) => `intro ${TAXI}\nTRY IT OUT LINKS\n${urls.join('\n')}\n`;

describe('try-it link order', () => {
  it('accepts the listing first in the README and the hotel first in the Devpost text', () => {
    expect(orderProblems(readme(LISTING, HOTEL, TAXI), devpost(HOTEL, TAXI))).toEqual([]);
  });
  it('reads only the "Try it" section, in first-seen order, once each', () => {
    const text = readme(LISTING, HOTEL, LISTING);
    expect(tryItSection(text)).not.toContain('steward');
    expect(addressesIn(tryItSection(text))).toEqual([LISTING, HOTEL]);
  });
  it('names a README that leads with another site, and one with no address', () => {
    expect(orderProblems(readme(HOTEL, LISTING), null)).toEqual([`README "Try it" should lead with the listing, leads with ${HOTEL}`]);
    expect(orderProblems('# X\n\n## Try it\n\nnothing here\n\n## Next\n', null)).toEqual(['README "Try it" lists no address']);
  });
  it('names a Devpost text that leads with the taxi, and ignores addresses before the links heading', () => {
    expect(orderProblems(readme(LISTING), devpost(TAXI, HOTEL))).toEqual([`Devpost links should lead with the hotel (D-94), lead with ${TAXI}`]);
  });
  it('holds for the repository README as committed', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    expect(orderProblems(readFileSync(join(root, 'README.md'), 'utf8'), null)).toEqual([]);
  });
});
