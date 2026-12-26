// "Read aloud" for one block of text (design-doc persona Priya: "read-aloud per block"; technical-doc §5.6 step 5:
// when a model's wording fails the fidelity check the original text is shown "with read-aloud", TD-45).
//
// The renderer draws the buttons, so the screen audit sees them: an `ss-button` right after an `ss-text-block`, marked
// `data-ss-read-block`, starting `hidden`. The renderer also marks a block `data-ss-original` when its text is the
// original copy because a model wording was rejected. This file only brings them to life:
//  - shown when the visitor has speech on, and always for an original-text block (they may need to hear exactly that
//    text and may not have turned speech on), never in lean, never where there is no device-local voice;
//  - a press reads that block (`speakBlock`: a press is a request, so it speaks even while speech is off);
//  - while anything is being read every one of these buttons says "Stop reading" and a press stops it, so the stop
//    control (WCAG 1.4.2) is always on screen where the visitor pressed, even with speech off and no footer control.
// Words come from the catalog copy table (speech.toggle, speech.stop), redrawn when the table changes. The text read
// is the block's own `text` attribute: exactly what the screen shows. Call `sync()` after each screen is drawn.
import { copyText, onCatalogCopyChange } from '../catalog/catalog-copy';
import type { Speech } from './speech';

export const BLOCK_READER_ATTR = 'data-ss-read-block';
export const ORIGINAL_ATTR = 'data-ss-original';

export type BlockReaderSpeech = Pick<Speech, 'state' | 'onChange' | 'speakBlock' | 'stop'>;

export interface BlockReaders {
  /** Shows, hides and words every block button under the root. Call after a screen is drawn. */
  sync(): void;
  unbind(): void;
}

const blockOf = (button: Element): Element | null => {
  const block = button.previousElementSibling;
  return block?.tagName === 'SS-TEXT-BLOCK' ? block : null;
};

export function bindBlockReaders(root: HTMLElement, speech: BlockReaderSpeech): BlockReaders {
  const sync = (): void => {
    const { available, voice, enabled, speaking } = speech.state;
    const words = copyText(speaking ? 'speech.stop' : 'speech.toggle');
    for (const button of root.querySelectorAll<HTMLElement>(`[${BLOCK_READER_ATTR}]`)) {
      const block = blockOf(button);
      const original = block?.hasAttribute(ORIGINAL_ATTR) === true;
      button.hidden = block === null || !available || !voice || !(enabled || original);
      button.setAttribute('label', words);
    }
  };
  const press = (event: Event): void => {
    const button = event.target instanceof Element ? event.target.closest(`[${BLOCK_READER_ATTR}]`) : null;
    if (button === null || !root.contains(button)) return;
    if (speech.state.speaking) speech.stop();
    else speech.speakBlock(blockOf(button)?.getAttribute('text') ?? '');
  };
  root.addEventListener('click', press);
  const stopSpeech = speech.onChange(sync);
  const stopCopy = onCatalogCopyChange(sync);
  sync();
  return {
    sync,
    unbind() {
      root.removeEventListener('click', press);
      stopSpeech();
      stopCopy();
    },
  };
}
