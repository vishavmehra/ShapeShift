/**
 * The virtual screen reader for the specs that read the shaped screens without a Mac (docs/testing.md §3, §8): the same walk
 * tests/sr/virtual.spec.ts makes, kept here so the Amara and key specs share it. An approximation, NOT evidence: it says nothing
 * about VoiceOver, NVDA or JAWS and proves no claim of compliance. The package is bundled for the page with esbuild (already a dev
 * dependency), so nothing comes from a CDN.
 *
 * VERIFY IN VIRTUAL-SCREEN-READER: start({ container }), next(), lastSpokenPhrase(), spokenPhraseLog(), stop() as in virtual.spec.ts, and
 * perform(command) with commands.moveToNextHeadingLevel1 (both are in the installed index.d.ts; a run has not confirmed them).
 */
import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

export const PACKAGE = '@guidepup/virtual-screen-reader';
const ROOT = new URL('../../../', import.meta.url);
export const installed = existsSync(new URL(`node_modules/${PACKAGE}/package.json`, ROOT));
export const NOT_INSTALLED = `${PACKAGE} is not installed (npm i -D ${PACKAGE}); this check is skipped, it is not a pass`;
/** Most "next" presses in one read-through of a screen; the read ends sooner, when a phrase repeats at the last item. */
const STEPS_MAX = 400; // the stay screen alone has Day, Month and Year selects, each read option by option, before its button
/** A phrase that names a control's kind and nothing else: a control read without its name. */
export const NAMELESS = /^(button|textbox|combobox|radio|checkbox|link|spinbutton)[, ]*$/i;

/** The package as one script for `page.addInitScript`: it puts the reader on `window.__virtual`. */
export async function bundleVirtual(): Promise<string> {
  if (!installed) return '';
  const built = await build({
    stdin: { contents: `import { virtual } from '${PACKAGE}'; window.__virtual = virtual;`, resolveDir: fileURLToPath(ROOT), loader: 'js' },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    define: { 'process.env.NODE_ENV': '"test"' },
    write: false,
    logLevel: 'silent',
  });
  return built.outputFiles[0]?.text ?? '';
}

export interface Heard {
  /** Everything spoken walking the shaped screen from its start with "next", until a phrase repeats. */
  readonly log: string[];
  /** What was spoken after the jump to the next level-1 heading from the start: a screen reader user's first move. */
  readonly afterHeadingJump: string;
}

/** Read the shaped screen (`main#ss-root`) twice over: once by heading jump, once from the top. */
export function listen(page: Page): Promise<Heard> {
  return page.evaluate(async (max) => {
    interface Virtual {
      start(options: { container: Element }): Promise<void>;
      next(): Promise<void>;
      stop(): Promise<void>;
      perform(command: unknown): Promise<void>;
      commands: { moveToNextHeadingLevel1: unknown };
      lastSpokenPhrase(): Promise<string>;
      spokenPhraseLog(): Promise<string[]>;
    }
    const virtual = (window as unknown as { __virtual: Virtual }).__virtual;
    const container = document.querySelector('#ss-root') ?? document.body;
    await virtual.start({ container });
    await virtual.perform(virtual.commands.moveToNextHeadingLevel1);
    const afterHeadingJump = await virtual.lastSpokenPhrase();
    await virtual.stop();

    await virtual.start({ container });
    let previous = '';
    for (let step = 0; step < max; step += 1) {
      await virtual.next();
      const phrase = await virtual.lastSpokenPhrase();
      if (phrase === previous) break;
      previous = phrase;
    }
    const log = await virtual.spokenPhraseLog();
    await virtual.stop();
    return { log, afterHeadingJump };
  }, STEPS_MAX);
}
