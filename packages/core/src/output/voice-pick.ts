// Which voice reads the screen. Pure.
//
// Only a voice that runs on this device may be chosen (`localService`). A network voice (Chrome's "Google ..." and
// Edge's "Online" voices) would send the text of a booking screen to its vendor, which is the path D-150a closed for
// the microphone and which models.md §5.4 closes here ("OS voices only"). No match means no voice: the caller says so
// in words (constraints B-05) and does not fall back to a voice of another language, which would read Hindi as English.
import type { VoiceLike } from './synth';

const norm = (tag: string): string => tag.replaceAll('_', '-').toLowerCase();

/**
 * The device-local voice for `locale` (BCP 47, for example `hi-IN`): an exact language-and-region match first, then the
 * same language (`en-US` for `en-IN`). Among equals the browser's default voice wins, else the first listed.
 * VERIFY IN BROWSER: `SpeechSynthesisVoice.localService` is true for OS voices and false for a server voice in
 * Chrome, Edge, Firefox and Safari (MDN, checked 2026-12-22).
 */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], locale: string): V | null {
  const want = norm(locale);
  const language = want.split('-')[0] ?? '';
  if (language === '') return null;
  const local = voices.filter((voice) => voice.localService === true);
  const exact = local.filter((voice) => norm(voice.lang) === want);
  const sameLanguage = local.filter((voice) => norm(voice.lang).split('-')[0] === language);
  const pool = exact.length > 0 ? exact : sameLanguage;
  return pool.find((voice) => voice.default) ?? pool[0] ?? null;
}
