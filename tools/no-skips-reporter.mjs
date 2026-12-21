// Node test reporter for CI (see `npm run test:sites:ci`). A skipped test is a failure there:
// the hotel freshness test skips when the pinned agentic-web clone is missing, and a skipped
// check proves nothing. Locally `npm run test:sites` lets such tests skip.
// It prints nothing for passing tests and sets a non-zero exit code if any test was skipped,
// so it is used next to the normal reporter: --test-reporter=spec --test-reporter=./tools/no-skips-reporter.mjs
export default async function* noSkips(source) {
  let skipped = 0;
  for await (const event of source) {
    if (event.type === 'test:pass' && (event.data.skip || event.data.todo)) {
      skipped += 1;
      const why = typeof event.data.skip === 'string' ? event.data.skip : 'skipped';
      yield `SKIPPED IN CI: ${event.data.name} (${why})\n`;
    }
  }
  if (skipped > 0) {
    process.exitCode = 1;
    yield `${skipped} skipped test(s): a skipped check proves nothing. Fix the cause (for the hotel network check, AGENTIC_WEB_CLONE).\n`;
  }
}
