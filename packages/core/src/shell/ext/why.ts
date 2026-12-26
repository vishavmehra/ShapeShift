// "Why this screen" (api-contracts §10F): the extension that remembers the plan facts of the screen on show, and
// `whyReport()`, the one place the report comes from. `Controller.explain()` and the control strip's "Why this screen" read it.
//
// What it keeps, per screen (technical-doc §6.1): the preset, the layout class, where the plan came from (shipped, cache or built
// live), the plan hash, how many details sit under "More details", each button's words and the action it drives, and, when the
// shell passes them, the audit gate's evidence (signed or live, the catalog hash, the time) and the layout half (`layout`, a
// LayoutWhy built by `buildLayoutWhy` where the shell solves the screen). The ability values are the size and chunk limit the
// layout used, read from that half: numbers the screen shows, never a measured value. Nothing else: no answer, no field
// value, no profile (R6), and it never holds `screen.root`. The button words come from the plan's copy keys through the screen's
// own text source, so they are the page's words and carry no visitor value.
//
// `ScreenShown.gate` is typed. `layout` is not on `ScreenShown` yet: it is read as unknown and checked, so a shell that does
// not pass it gives a report with no layout half and no ability, and one that does is picked up without a change here.
import { planHash } from '../../compile/plan-hash';
import { isBindingPath } from '../../compile/plan-walk';
import type { CatalogHash, IsoTimestamp, LayoutWhy, SafeText, WhyBinding, WhyReport, WhyShown } from '../../types';
import type { ScreenShown, ShellExtension } from '../extensions';
import { MODE_PRESET } from '../modes';

/** What the audit gate says about the screen it let through. */
export interface GateFacts {
  readonly via: 'signature' | 'live';
  readonly catalogHash: CatalogHash;
  readonly ts?: IsoTimestamp;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/;

/** The gate's evidence when the shell passed it and it has the expected shape; otherwise nothing. */
function gateOf(screen: ScreenShown): GateFacts | undefined {
  const raw: unknown = Reflect.get(screen, 'gate');
  if (typeof raw !== 'object' || raw === null) return undefined;
  const via: unknown = Reflect.get(raw, 'via');
  const catalogHash: unknown = Reflect.get(raw, 'catalogHash');
  const ts: unknown = Reflect.get(raw, 'ts');
  if ((via !== 'signature' && via !== 'live') || typeof catalogHash !== 'string' || !SHA256_HEX.test(catalogHash)) return undefined;
  return {
    via,
    catalogHash: catalogHash as CatalogHash,
    ...(typeof ts === 'string' && ISO_TIMESTAMP.test(ts) ? { ts: ts as IsoTimestamp } : {}),
  };
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The layout half when the shell passed one of the shape `buildLayoutWhy` writes; otherwise nothing. */
function layoutOf(screen: ScreenShown): LayoutWhy | undefined {
  const raw: unknown = Reflect.get(screen, 'layout');
  if (!isRecord(raw) || raw['v'] !== 1 || typeof raw['classId'] !== 'string' || typeof raw['pages'] !== 'number') return undefined;
  const target = raw['target'];
  if (!isRecord(target) || typeof target['px'] !== 'number' || !(raw['chunkLimit'] === null || typeof raw['chunkLimit'] === 'number')) return undefined;
  if (!isRecord(raw['structural']) || typeof raw['estimateS'] !== 'number' || !Array.isArray(raw['rejected'])) return undefined;
  return raw as unknown as LayoutWhy;
}

/** Each of the screen's buttons: its words as drawn, and the action it drives. Copy keys only: a bound data value is never read. */
function bindingsOf(screen: ScreenShown): readonly WhyBinding[] {
  const out: WhyBinding[] = [];
  for (const node of screen.plan.nodes) {
    const action = node.bind?.action;
    const ref = node.label ?? node.legend ?? node.text;
    if (action === undefined || ref === undefined || isBindingPath(ref)) continue;
    let words = '';
    try {
      words = screen.source.lines(ref)[0] ?? '';
    } catch {
      words = ''; // a render fault is the renderer's; the report just leaves the line out
    }
    if (words.trim() !== '') out.push({ label: words as SafeText, action });
  }
  return out;
}

let latest: WhyShown | null = null;
/** Bumped by every screen and by stop: a hash that finishes for an older screen is dropped. */
let turn = 0;

function shownFacts(screen: ScreenShown, hash: WhyShown['planHash']): WhyShown {
  const gate = gateOf(screen);
  const layout = layoutOf(screen);
  return {
    shown: true,
    preset: MODE_PRESET[screen.mode],
    classId: screen.plan.class,
    ...(layout === undefined ? {} : { ability: { targetPx: layout.target.px, chunkLimit: layout.chunkLimit }, layout }),
    planSource: screen.plan.source,
    planHash: hash,
    ...(gate === undefined ? {} : { catalogHash: gate.catalogHash }),
    // A shown screen passed the gate (it fails closed), so `pass` is the only result there is; `verified` is true only for a signed record.
    audit: gate === undefined ? null : { result: 'pass', verified: gate.via === 'signature', ...(gate.ts === undefined ? {} : { ts: gate.ts }) },
    bindings: bindingsOf(screen),
    hiddenDetails: screen.plan.moreDetails.length,
  };
}

export const whyExtension: ShellExtension = {
  onBoot: () => () => {
    turn += 1;
    latest = null; // a stopped shell has no screen on show
  },
  onScreen(screen) {
    turn += 1;
    const mine = turn;
    latest = null; // the old screen is gone; the new one is reported once its hash is known (a few milliseconds)
    // ponytail: a failed hash leaves "no screen yet" rather than a made-up one; WebCrypto is there on https and localhost.
    void planHash(screen.plan).then(
      (hash) => {
        if (turn === mine) latest = shownFacts(screen, hash);
      },
      () => undefined,
    );
  },
};

/** The report for the screen on show, or `{ shown: false }` when none has been shown yet. Never throws, never holds personal data. */
export function whyReport(): WhyReport {
  return latest ?? { shown: false };
}
