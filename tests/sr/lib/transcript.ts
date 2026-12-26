/**
 * Screen-reader transcripts (docs/testing.md §8.2, CLAUDE.md §13.4). A transcript is the phrases VoiceOver
 * spoke, one per line, in tests/sr/__transcripts__/<scenario>.<mode>.txt.
 *
 *   normal run     compares with the file; a different transcript fails, a missing file fails
 *   SR_UPDATE=1    writes the file. Only a person who has listened to the run sets this, and says why in the commit.
 *                  Never set it to turn a red run green.
 *
 * Normalised so a diff is about words, not luck: spacing, the booking reference, clock times, and the demo
 * guest's name and email (R6: no personal data in a log, even a made-up one).
 */
import { expect, test } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GUEST } from '../../support/hotel';
import { escapeRe } from './speech';

const DIR = new URL('../__transcripts__/', import.meta.url);

const MASKS: readonly (readonly [RegExp, string])[] = [
  [/\bSB-\d{4}\b/g, 'SB-NNNN'],
  [/\b\d{1,2}:\d{2}\b/g, 'HH:MM'],
  [new RegExp(escapeRe(GUEST.email), 'gi'), '<guest email>'],
  [new RegExp(escapeRe(GUEST.name), 'gi'), '<guest name>'],
];

export function normalise(log: readonly string[]): string[] {
  return log
    .map((phrase) => MASKS.reduce((text, [pattern, mask]) => text.replace(pattern, mask), phrase.replace(/\s+/g, ' ').trim()))
    .filter((phrase) => phrase !== '');
}

/** Compare (or, with SR_UPDATE=1, record) the transcript of one scenario in one mode. The actual one is always attached to the report. */
export async function expectTranscript(scenario: string, mode: string, log: readonly string[]): Promise<void> {
  const actual = `${normalise(log).join('\n')}\n`;
  await test.info().attach(`${scenario}.${mode}.actual.txt`, { body: actual, contentType: 'text/plain' });
  const file = new URL(`${scenario}.${mode}.txt`, DIR);
  if (process.env['SR_UPDATE'] === '1') {
    mkdirSync(fileURLToPath(DIR), { recursive: true });
    writeFileSync(fileURLToPath(file), actual);
    test.info().annotations.push({ type: 'transcript-updated', description: `${scenario}.${mode}.txt: a person must listen before this is committed` });
    return;
  }
  if (!existsSync(file)) {
    throw new Error(`No transcript tests/sr/__transcripts__/${scenario}.${mode}.txt. Record it once with SR_UPDATE=1, listen to the run, then commit it.`);
  }
  expect(actual, `the transcript differs from tests/sr/__transcripts__/${scenario}.${mode}.txt: a regression, or an intended change a person has listened to (SR_UPDATE=1)`).toBe(
    readFileSync(file, 'utf8'),
  );
}
