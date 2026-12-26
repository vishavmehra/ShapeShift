// The test-session banner as a shell extension (T-356; docs/user-testing.md §3.1 and §7P): a page opened with `?ss_session=Pn` shows one visible line,
// "Test session — nothing is really booked" (copy key debug.session.banner), and nothing else changes. It is off unless the build allows it: the generated
// flag __SS_ALLOW_FAULTS__ (tools/lib/build-env.mjs: true in local and preview builds, false in production, and `true` in production is a build error). Why: on a
// production page the same link would tell a real visitor that nothing is really booked while a real booking is made (R3, security.md AC-06).
// The flag is read the closed way (`typeof ... === 'boolean' && ...`) so a build that does not define it, a test or a tool, allows nothing; and it is read
// when the hook runs, so a production bundle folds the whole branch away. The words come from the copy table and the page address is parsed by
// debug/session-banner.ts; this file reads no storage, makes no request, keeps no label and moves no focus (R4, R6, R7).
// Limit: it runs when Site mode boots, so on a page that loads the engine only after the visitor picks a mode (the hotel's home page) the banner appears
// then, not before. A banner from the first paint needs the site's own glue to load the bundle early for this link (scratchpad/integration/b16-proxy/register.txt).
import { installSessionBanner } from '../../debug/session-banner';
import type { BootContext, ShellExtension } from '../extensions';

declare const __SS_ALLOW_FAULTS__: boolean | undefined;
const COPY_KEY = 'debug.session.banner';

export const sessionBannerExtension: ShellExtension = {
  onBoot(ctx: BootContext): void {
    // One conditional expression on the define, with the work in `show`: the bundler drops a branch it can see is dead, but keeps what the code after a
    // dead `if (!allowed) return` names (test/debug/fault-fold.test.ts).
    return typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__ ? show(ctx) : undefined;
  },
};

function show(ctx: BootContext): void {
  const doc = ctx.root.ownerDocument;
  const text = ctx.copyFor(ctx.locale)(COPY_KEY);
  if (text === undefined) return; // no words, no banner: a string is never made up here
  installSessionBanner(doc, doc.defaultView?.location.search ?? '', true, text);
}
