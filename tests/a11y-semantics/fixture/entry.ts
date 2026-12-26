/**
 * Test-only bundle entry (never shipped). The catalog fixture entry registers the catalog and sets up window.ssFixture
 * (mount, runAxe, events); this adds the keyboard adapter exactly as the shell wires it (input/keyboard/attach.ts), for
 * the digit jump, and a few readers the specs need.
 */
import '../../../packages/core/test/catalog/fixture/entry';
import { attachKeyboard } from '../../../packages/core/src/input/keyboard/attach';

declare global {
  interface Window {
    /** Puts the keyboard rules on the fixture root; returns nothing to undo (a page load resets it). */
    a11yAttachKeyboard(): void;
  }
}

window.a11yAttachKeyboard = (): void => {
  const root = document.getElementById('ss-fixture-root');
  if (root === null) throw new Error('fixture root #ss-fixture-root is missing');
  attachKeyboard(root, { note: () => undefined });
};
