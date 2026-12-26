/**
 * Reading VoiceOver's speech: wait until it has finished, take what it said between two points, walk the
 * page with VO+Right. These waits are real time on the Mac's speech, not on the page: the page's own clock
 * is pinned or moved with page.clock (docs/testing.md §6), never waited on.
 *
 * VERIFY IN GUIDEPUP: spokenPhraseLog() holds speech that no Guidepup command asked for (a focus move or a
 * live region caused by page code). If a run shows empty logs after a screen change, start VoiceOver with
 * Guidepup's capture option for that (see the options of voiceOver.start in the installed version).
 */
import type { VoiceOver } from './vo';

const POLL_MS = 150;
/** The log has not grown for this long: VoiceOver has finished speaking. */
const QUIET_MS = 900;
const SETTLE_MAX_MS = 12_000;
/** Most VO+Right presses in one read-through; a screen is far shorter. */
const STEPS_MAX = 60;

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Wait until VoiceOver stops speaking; returns the whole log so far. */
export async function settle(vo: VoiceOver): Promise<string[]> {
  const started = Date.now();
  let log = await vo.spokenPhraseLog();
  let quietSince = Date.now();
  while (Date.now() - started < SETTLE_MAX_MS && Date.now() - quietSince < QUIET_MS) {
    await sleep(POLL_MS);
    const next = await vo.spokenPhraseLog();
    if (next.length !== log.length) quietSince = Date.now();
    log = next;
  }
  return log;
}

/** What VoiceOver says because of `act` alone: speech settled before, log cleared, `act`, speech settled after. */
export async function hear(vo: VoiceOver, act: () => Promise<void>): Promise<string[]> {
  await settle(vo);
  await vo.clearSpokenPhraseLog();
  await act();
  return settle(vo);
}

/** VO+Right until a phrase matches `stop`, the same phrase comes twice (the end), or STEPS_MAX presses. */
export async function readUntil(vo: VoiceOver, stop: RegExp): Promise<string[]> {
  const heard: string[] = [];
  for (let step = 0; step < STEPS_MAX; step += 1) {
    await vo.next();
    const phrase = await vo.lastSpokenPhrase();
    if (phrase === heard.at(-1)) break;
    heard.push(phrase);
    if (stop.test(phrase)) break;
  }
  return heard;
}

const lower = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** How many times `text` is said, case and spacing ignored. A phrase with it twice counts twice. */
export function timesSaid(log: readonly string[], text: string | RegExp): number {
  const joined = lower(log.join('\n'));
  if (typeof text === 'string') return joined.split(lower(text)).length - 1;
  return (joined.match(new RegExp(text.source, 'gi')) ?? []).length;
}

const has = (phrase: string, text: string | RegExp): boolean =>
  typeof text === 'string' ? lower(phrase).includes(lower(text)) : new RegExp(text.source, 'i').test(phrase);

/** Where in the log `text` is first said (a phrase index), or -1. */
export const firstSaid = (log: readonly string[], text: string | RegExp): number => log.findIndex((phrase) => has(phrase, text));

/** Where in the log `text` is last said (a phrase index), or -1. */
export const lastSaid = (log: readonly string[], text: string | RegExp): number => log.map((phrase) => has(phrase, text)).lastIndexOf(true);

/** "₹8,400" as a screen reader may say it: the symbol or a word for it (or none), then the digits with or without the comma. */
export const amountRe = (shown: string): RegExp => new RegExp(shown.replace(/^\D+/, '').replace(',', '[, ]?'));

/** A literal as a regular expression source. */
export const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The failure note when nothing was captured at all: the usual cause is the capture option, not the page. */
export const SILENT = 'VoiceOver captured no speech: is the browser window in front, and is the capture option set? (VERIFY IN GUIDEPUP, tests/sr/lib/speech.ts)';
