/**
 * Support for tests/e2e/inputs-ext.spec.ts: puts the voice and head extensions on the hotel page the way the page glue will
 * (scratchpad/integration/b4/register.txt), at the network edge, until the glue and the bundle's exports are in; and counts
 * the page's requests for a microphone or a camera.
 */
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const GLUE = `
  core.registerExtension(core.voiceExtension({ load: () => import(new URL("shapeshift/shapeshift-voice.js", base).href) }));
  core.registerExtension(core.headExtension({ load: () => import(new URL("shapeshift/shapeshift-head.js", base).href) }));
`;

let bundle: Promise<string> | undefined;
/** The engine bundle with the two extensions exported, for as long as the shipped bundle does not export them. */
const withExtensions = (): Promise<string> =>
  (bundle ??= build({
    stdin: {
      contents: [
        "export * from './packages/core/src/index.ts';",
        "export { voiceExtension } from './packages/core/src/shell/ext/voice.ts';",
        "export { headExtension } from './packages/core/src/shell/ext/head.ts';",
      ].join('\n'),
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    define: { __SS_ALLOW_FAULTS__: 'false' },
    logLevel: 'silent',
  }).then((r) => r.outputFiles[0]?.text ?? ''));

export async function register(page: Page): Promise<void> {
  const fulfil = async (route: Parameters<Parameters<Page['route']>[1]>[0], body: string): Promise<void> => {
    const response = await route.fetch();
    await route.fulfill({ response, body, headers: { ...response.headers(), 'content-length': String(new TextEncoder().encode(body).length) } });
  };
  await page.route('**/js/shaped-start.js', async (route) => {
    const text = await (await route.fetch()).text();
    await fulfil(route, text.includes('voiceExtension') ? text : text.replace('const boot = core.startSite(', `${GLUE}\n  const boot = core.startSite(`));
  });
  await page.route('**/shapeshift/shapeshift.js', async (route) => {
    const text = await (await route.fetch()).text();
    await fulfil(route, text.includes('voiceExtension') ? text : await withExtensions());
  });
}

declare global {
  interface Window {
    __media: number;
  }
}

/** Counts every microphone or camera request; hides Web Speech; lists every request the page makes. */
export async function watch(page: Page): Promise<{ requests: () => string[]; media: () => Promise<number> }> {
  await page.addInitScript(() => {
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(window, name, { value: undefined, configurable: true });
    window.__media = 0;
    const devices = navigator.mediaDevices as MediaDevices | undefined;
    if (devices === undefined) return;
    const ask = devices.getUserMedia.bind(devices);
    devices.getUserMedia = (constraints) => {
      window.__media += 1;
      return ask(constraints);
    };
  });
  const seen: string[] = [];
  page.on('request', (r) => seen.push(new URL(r.url()).pathname));
  return { requests: () => seen, media: () => page.evaluate(() => window.__media) };
}
