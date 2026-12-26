// The public build constants (env.template.md 6.2; T-280, NEW-36). `tools/build-core.mjs` bakes them into the bundle with esbuild's `define`
// (`tools/lib/build-env.mjs` for the flags, `tools/lib/build-public.mjs` for the name and the public key), so a bundle knows what it was built as. A build that
// defines nothing (a test, a tool) gets the CLOSED default of each: production, faults off, no key. All four are PUBLIC values; nothing private is read here.
// Nothing imports this file into the engine yet, so esbuild drops it and the bundle does not grow; the first reader pays for the bytes it uses.
declare const __SS_ENV__: string | undefined;
declare const __SS_ALLOW_FAULTS__: boolean | undefined;
declare const __SS_SIGNING_PUBKEY__: string | undefined;

export type BuildEnvName = 'local' | 'preview' | 'production';

const nameOf = (value: string | undefined): BuildEnvName => (value === 'local' || value === 'preview' ? value : 'production');

/** What the bundle was built as. Anything but `local` or `preview`, including not defined, is `production`. */
export const SS_ENV: BuildEnvName = nameOf(typeof __SS_ENV__ === 'string' ? __SS_ENV__ : undefined);

/** True only when the build allowed `?ss_fault=` (never in production). Read the closed way: not defined is false. */
export const SS_ALLOW_FAULTS: boolean = typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__;

/** Where the model weights are fetched from: '' is this page's own origin, which is the only place they come from (D-182, NEW-36). Not injected, so no build can point it elsewhere. */
export const SS_MODELS_ORIGIN = '';

/** The Ed25519 public key the build was given, base64 of 32 bytes, or '' when none. A public value (it is also in `attest/public-key.json`). */
export const SS_SIGNING_PUBKEY: string = typeof __SS_SIGNING_PUBKEY__ === 'string' ? __SS_SIGNING_PUBKEY__ : '';
