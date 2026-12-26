/**
 * The VoiceOver fixture for tests/sr/*.vo.spec.ts (docs/testing.md §8). Guidepup's `voiceOverTest` is loaded
 * only where it can run: on macOS, with @guidepup/playwright installed. Anywhere else the specs get a stub
 * `test` and `skipReason`, and each spec calls `skipUnlessVoiceOver()`, so a missing package or a Windows or
 * Linux runner reads as "skipped, with the reason", never as a failure and never as a pass.
 *
 * VoiceOver here is evidence only for what it says on the Mac it runs on (R7): no claim of compliance.
 */
import { test as base } from '@playwright/test';
import { platform } from 'node:os';

/** The part of Guidepup's VoiceOver that the specs use. */
// VERIFY IN GUIDEPUP: these names and signatures at install (@guidepup/guidepup, @guidepup/playwright).
export interface VoiceOver {
  /** @guidepup/playwright: put the VoiceOver cursor in the browser's web content. */
  navigateToWebContent(): Promise<void>;
  /** VO+Right. */
  next(): Promise<void>;
  lastSpokenPhrase(): Promise<string>;
  spokenPhraseLog(): Promise<string[]>;
  clearSpokenPhraseLog(): Promise<void>;
}

const refuse = (): Promise<never> => Promise.reject(new Error('VoiceOver is not available here: the spec should have been skipped'));
const unavailable: VoiceOver = {
  navigateToWebContent: refuse,
  next: refuse,
  lastSpokenPhrase: refuse,
  spokenPhraseLog: refuse,
  clearSpokenPhraseLog: refuse,
};
const stub = base.extend<{ voiceOver: VoiceOver }>({
  voiceOver: async ({}, use) => {
    await use(unavailable);
  },
});
export type SrTest = typeof stub;

const PACKAGE = '@guidepup/playwright';

async function load(): Promise<{ test: SrTest; skipReason: string | null }> {
  if (platform() !== 'darwin') return { test: stub, skipReason: 'VoiceOver runs on macOS only' };
  try {
    const found = (await import(PACKAGE)) as { voiceOverTest?: unknown };
    if (found.voiceOverTest === undefined) return { test: stub, skipReason: `${PACKAGE} has no voiceOverTest (VERIFY IN GUIDEPUP: export name)` };
    return { test: found.voiceOverTest as SrTest, skipReason: null };
  } catch {
    return { test: stub, skipReason: `${PACKAGE} is not installed (npm i -D @guidepup/guidepup @guidepup/playwright)` };
  }
}

const loaded = await load();
export const test: SrTest = loaded.test;
export const skipReason: string | null = loaded.skipReason;
export { expect } from '@playwright/test';

/** Call once at the top of a spec file. */
export function skipUnlessVoiceOver(): void {
  test.skip(skipReason !== null, skipReason ?? undefined);
}
