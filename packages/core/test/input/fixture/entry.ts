/**
 * Test-only bundle entry (never shipped): the real catalog, the real tap listener, the intent bus
 * and the keyboard adapter wired the way the shell will wire them, observed from keyboard.pw.ts
 * through window.ssInput. The sink answers at once; the busy and stale rules are proven in unit tests.
 */
import { registerCatalog } from '../../../src/catalog/register';
import type { SsChoiceCards } from '../../../src/catalog/ss-choice-cards';
import type { SsChoiceList } from '../../../src/catalog/ss-choice-list';
import { domTargets } from '../../../src/input/dom-targets';
import { createIntentBus, type Emitted, type Intent } from '../../../src/input/intent-bus';
import { attachKeyboard } from '../../../src/input/keyboard/attach';
import { listenForTaps } from '../../../src/shell/intents';
import type { Tap } from '../../../src/shell/surface';
import type { InputModality } from '../../../src/types';

declare global {
  interface Window {
    ssInput: {
      readonly taps: Tap[];
      readonly clicks: { shaped: number; plain: number };
      /** Each keydown as it reaches the document: the key, then "!" if something called preventDefault. */
      readonly keys: string[];
      emit(intent: Intent, via: InputModality): Emitted;
      activeId(): string;
    };
  }
}

registerCatalog({ announceMinGapMs: 0 });
const root = document.getElementById('ss-root') as HTMLElement;
(document.getElementById('rooms') as SsChoiceCards).items = [1, 2, 3].map((n) => ({
  value: `r${n}`, title: `Room ${n}`, lines: [`Line ${n}`], button: `Choose room ${n}`,
}));

const options = (what: string): { value: string; label: string }[] => [1, 2, 3].map((n) => ({ value: `${what}${n}`, label: `${what} ${n}` }));
(document.getElementById('immediate') as SsChoiceList).items = options('Meal');
(document.getElementById('radios') as SsChoiceList).items = options('Floor');

const taps: Tap[] = [];
const clicks = { shaped: 0, plain: 0 };
const keys: string[] = [];
const sink = (tap: Tap): Promise<boolean> => {
  taps.push(tap);
  return Promise.resolve(true);
};
const bus = createIntentBus({ sink, targets: domTargets(root) });
listenForTaps(root, (tap) => void bus.submit(tap));
attachKeyboard(root, bus);

root.addEventListener('click', () => (clicks.shaped += 1));
document.getElementById('plain')?.addEventListener('click', () => (clicks.plain += 1));
document.addEventListener('keydown', (e) => keys.push(e.defaultPrevented ? `${e.key}!` : e.key));

window.ssInput = {
  taps,
  clicks,
  keys,
  emit: (intent, via) => bus.emit(intent, via),
  activeId: () => {
    const a = document.activeElement;
    return `${a?.closest('ss-button')?.getAttribute('label') ?? a?.tagName}`;
  },
};
