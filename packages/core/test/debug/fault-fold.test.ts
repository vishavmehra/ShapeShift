// What a production bundle must not carry (gaps T-441, T-466; the bundle budget, D-80): the `?ss_fault` fetch layer (debug/fault.ts), the `?ss_session` banner,
// the debug panel's screen hook, and the threshold range table (config/thresholds.ts), none of which a visitor's build ever runs. The bundler counts a use inside a
// dead `if` or after an early `return` as a use, so each hook is ONE conditional expression on the define, with the work in a function the dead branch alone names.
// This builds the real entry with the production flags and with the local ones: the words are gone from the first and present in the second (so the check can fail).
// Same method as debug/shell-faults.test.ts and shell/ext/debug.test.ts, for the parts those do not cover.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFaults } from '../../src/debug/install-fault';

const ENTRY = fileURLToPath(new URL('../../src/index.ts', import.meta.url));
const bundle = async (faults: 'true' | 'false'): Promise<string> => {
  const out = await build({
    entryPoints: [ENTRY], bundle: true, write: false, minify: true, legalComments: 'none', format: 'esm', platform: 'browser', target: 'es2022',
    define: { __SS_ALLOW_FAULTS__: faults, __SS_DEBUG__: 'false' }, logLevel: 'silent',
  });
  return out.outputFiles[0]?.text ?? '';
};

// Words only the dev-only code carries. A copy-table key is not one (en.json holds "debug.session.banner" in every build).
const MARKERS = {
  'fault.ts, the fetch layer': ['simulated: the stream broke', 'Part of an answer', 'proxy down', '/attest/records.json', 'peer_hang', 'provider_midstream', 'ss_fault'],
  'the session banner': ['data-ss-session-banner', 'ss_session'],
  'the range table and its checks (config/thresholds.ts)': ['DWELL_COOLDOWN_MS', 'must not exceed', 'TARGET_SIZES_PX must be'],
} as const;

describe('production: no dev-only code is in the shipped bundle', () => {
  it.each(Object.entries(MARKERS))('with faults off, none of the words of %s is in the bundle', async (_name, words) => {
    const code = await bundle('false');
    for (const word of words) expect(code, word).not.toContain(word);
  }, 120_000);

  it.each(Object.entries(MARKERS))('with a local build they are (so the check above can fail): %s', async (_name, words) => {
    const code = await bundle('true');
    for (const word of words) expect(code, word).toContain(word);
  }, 120_000);
});

describe('installFaults: the build says no, or says nothing', () => {
  afterEach(() => {
    vi.stubGlobal('__SS_ALLOW_FAULTS__', false);
    installFaults({ location: { search: '', origin: 'https://x.test' }, fetch: vi.fn() as unknown as typeof fetch }); // no fault in force for the next test
    vi.unstubAllGlobals();
  });
  const host = (search: string) => ({ location: { search, origin: 'https://hotel.test' }, fetch: vi.fn() as unknown as typeof fetch });

  it('a build that defines the flag false ignores the link, even when the caller says allowed', () => {
    vi.stubGlobal('__SS_ALLOW_FAULTS__', false);
    expect(installFaults(host('?ss_fault=turn_throw'), true)).toBeNull();
  });
  it('a build that defines the flag true honours the link', () => {
    vi.stubGlobal('__SS_ALLOW_FAULTS__', true);
    expect(installFaults(host('?ss_fault=turn_throw'))).toBe('turn_throw');
  });
  it('a build that defines nothing (a test, a tool) allows nothing by default, and what the caller says when it says so', () => {
    expect(installFaults(host('?ss_fault=turn_throw'))).toBeNull();
    expect(installFaults(host('?ss_fault=turn_throw'), true)).toBe('turn_throw');
  });
  it('a name that is not one of the fifteen injects nothing, even in a local build', () => {
    vi.stubGlobal('__SS_ALLOW_FAULTS__', true);
    for (const search of ['?ss_fault=nope', '?ss_fault=', '?ss_fault=turn_throw&ss_fault=idb_down', '']) expect(installFaults(host(search)), search).toBeNull();
  });
});
