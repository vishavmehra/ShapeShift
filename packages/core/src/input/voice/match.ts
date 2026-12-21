// The voice matcher (technical-doc §5.7, flow.md S-22): one transcript against the labels on the
// current screen. Pure, deterministic, no model and no network (R2). A result names only a
// candidate the caller passed in, a closed command, or the visitor's own question; so no transcript
// can ever reach an action that is not on screen (PR-18).
//
//   score  = VOICE_TOKEN_WEIGHT x word overlap + the rest x sound overlap, per label (models §10B)
//   press  = top score >= VOICE_ACCEPT and it beats the second by VOICE_MARGIN
//   ask    = top >= VOICE_ASK_MIN but not sure, or two too close: "Did you mean ...?", never an act
//   none   = nothing close enough
// Order: a closed command, then a question (it goes to the Concierge even if it names an option:
// "is the garden room refundable" must not choose the garden room), then the screen's labels.
// Hidden words stay few: a control that asks for a confirmation (`commit`) is matched by its own
// visible label only, never by a synonym such as "continue".
import { VOICE_ACCEPT, VOICE_ASK_MIN, VOICE_MARGIN, VOICE_MAX_CHARS, VOICE_TOKEN_WEIGHT } from '../../config/thresholds';
import type { Lexicon, Phrases } from './lexicon';
import { sameTokens, similarity, tokens } from './text';
import type { Candidate, MatchResult } from './types';

export interface MatchConfig {
  readonly accept: number;
  readonly margin: number;
  readonly askMin: number;
  readonly maxChars: number;
  readonly tokenWeight: number;
}

export const DEFAULT_MATCH: MatchConfig = {
  accept: VOICE_ACCEPT,
  margin: VOICE_MARGIN,
  askMin: VOICE_ASK_MIN,
  maxChars: VOICE_MAX_CHARS,
  tokenWeight: VOICE_TOKEN_WEIGHT,
};

const NONE: MatchResult = { kind: 'none' };
/** Float noise only (0.82 - 0.72 is not exactly 0.1). Not a tunable: it is far below any step the scores can take. */
const EPS = 1e-9;
const isDigits = (t: string): boolean => /^\d+$/.test(t);

/** Number words to digits, then filler out. A phrase made only of filler keeps its words. */
function content(toks: readonly string[], lex: Lexicon): string[] {
  const canon = toks.map((t) => (lex.digits.has(t) ? String(lex.digits.get(t)) : t));
  const kept = canon.filter((t) => !lex.filler.has(t));
  return kept.length > 0 ? kept : canon;
}

/** "the second one", "number 3", "last": which option, counting from 1, or "last". Whole utterance only. */
export function ordinalOf(toks: readonly string[], lex: Lexicon): number | 'last' | undefined {
  let strong: number | 'last' | undefined;
  let weak: number | undefined;
  let weakIsWord = false; // the number was spoken as a word, not written as digits
  for (const t of toks) {
    const ord = lex.ordinals.get(t);
    const value = ord ?? (lex.last.has(t) ? 'last' : undefined);
    if (value !== undefined) {
      if (strong !== undefined && strong !== value) return undefined;
      strong = value;
      continue;
    }
    const num = isDigits(t) ? Number(t) : lex.digits.get(t);
    if (num !== undefined) {
      // "first one": the bare noun "one" is noise next to a real ordinal; any other number clashes with it.
      if (strong === undefined && weak !== undefined && weak !== num) return undefined;
      weak = num;
      weakIsWord = !isDigits(t);
      continue;
    }
    if (!lex.filler.has(t) && !lex.numberNoise.has(t)) return undefined;
  }
  if (strong !== undefined) return weak === undefined || (weak === 1 && weakIsWord) ? strong : undefined;
  return weak !== undefined && weak >= 1 ? weak : undefined;
}

const aliasesOf = (c: Candidate, lex: Lexicon): Phrases => {
  if (c.commit !== undefined) return []; // a confirmation-bearing control answers to its own label only
  switch (c.intent.kind) {
    case 'back':
      return lex.alias.back;
    case 'more':
      return lex.alias.more;
    case 'activate':
      return lex.alias.primary;
    case 'choose':
      return [];
  }
};

interface Scored {
  readonly candidate: Candidate;
  readonly score: number;
}

/** Every candidate with its score, best first; equal scores keep the screen's reading order. */
function rank(toks: readonly string[], screen: readonly Candidate[], lex: Lexicon, cfg: MatchConfig): Scored[] {
  const said = content(toks, lex);
  const options = screen.filter((c) => c.intent.kind === 'choose');
  const ord = ordinalOf(toks, lex);
  const picked = ord === undefined ? undefined : options[(ord === 'last' ? options.length : ord) - 1];
  const scored = screen.map((candidate): Scored => {
    const names = [tokens(candidate.label), ...aliasesOf(candidate, lex)];
    const best = Math.max(...names.map((n) => similarity(said, content(n, lex), cfg.tokenWeight)));
    return { candidate, score: candidate === picked ? 1 : best };
  });
  return scored.sort((a, b) => b.score - a.score);
}

function decide(ranked: readonly Scored[], screen: readonly Candidate[], cfg: MatchConfig): MatchResult {
  const [top, second] = ranked;
  if (top === undefined || top.score + EPS < cfg.askMin) return NONE;
  const gap = second === undefined ? 1 : top.score - second.score;
  if (top.score + EPS >= cfg.accept && gap + EPS >= cfg.margin) return { kind: 'press', candidate: top.candidate, score: top.score };
  if (second !== undefined && second.score + EPS >= cfg.askMin && gap + EPS < cfg.margin) {
    const pair = [top.candidate, second.candidate].sort((a, b) => screen.indexOf(a) - screen.indexOf(b));
    return { kind: 'ask-which', candidates: [pair[0] as Candidate, pair[1] as Candidate] };
  }
  return { kind: 'ask', candidate: top.candidate, score: top.score };
}

/** Whole-utterance match against a list of phrases, ignoring filler on both sides ("help please" is "help"). */
const has = (phrases: Phrases, toks: readonly string[], lex: Lexicon): boolean => {
  const said = content(toks, lex);
  return phrases.some((p) => sameTokens(content(p, lex), said));
};

/**
 * The utterance is one label (or alias) said whole. Without a "?" filler is ignored, so a label that
 * starts with a question word ("Is this correct") is still the label in "is this correct please".
 * With a "?" it must be the bare words: "garden room?" is a question, "garden room" is the label.
 */
function labelSaid(raw: string, toks: readonly string[], screen: readonly Candidate[], lex: Lexicon): boolean {
  const blind = !raw.trimEnd().endsWith('?');
  const said = blind ? content(toks, lex) : toks;
  return screen.some((c) => [tokens(c.label), ...aliasesOf(c, lex)].some((p) => sameTokens(blind ? content(p, lex) : p, said)));
}

export function matchUtterance(
  raw: string,
  screen: readonly Candidate[],
  lex: Lexicon,
  cfg: MatchConfig = DEFAULT_MATCH,
): MatchResult {
  if (raw.length > cfg.maxChars) return NONE;
  const toks = tokens(raw);
  if (toks.length === 0) return NONE;
  for (const name of ['help', 'repeat', 'pause'] as const) {
    if (has(lex.commands[name], toks, lex)) return { kind: 'command', intent: { kind: name } };
  }
  const asking = raw.trimEnd().endsWith('?') || lex.question.has(toks[0] ?? '');
  if (asking && !labelSaid(raw, toks, screen, lex)) return { kind: 'question', text: raw.trim() };
  return decide(rank(toks, screen, lex, cfg), screen, cfg);
}
