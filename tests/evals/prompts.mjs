// node tests/evals/prompts.mjs lint | budgets | docs-blocks | docs-check [file]   (npm run prompts:lint, npm run prompts:budgets)
// lint: header on every agent prompt, declared variables = used placeholders, no {{...}}, no profile vocabulary, and each site's prompt-versions.json
// (the ss.turn label registry, T-645) equals what the headers say. Exit 1 on a problem.
// budgets: size of each prompt against docs/prompts.md 9B and the regression ceiling in sets/budgets.json. Exit 1 over the ceiling;
// being over the documented token budget is reported, not failed (the documented figures predate the shared rules; see the report).
// docs-blocks: print every prompt as the ```text block docs/prompts.md should hold (T-648). docs-check: compare docs/prompts.md with the HOCON prompts;
// docs/ never reaches GitHub, so a checkout without the file says so and passes. Exit 1 on a difference.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { blocksAsMarkdown, compareDocs } from './lib/prompt-docs.mjs';
import { sitesDirOf } from '../../tools/lib/sites.mjs';
import { staleAll } from '../../tools/lib/prompt-versions.mjs';
import { budgetRows, lintAll } from './lib/prompt-lint.mjs';

const command = process.argv[2];
if (command === 'lint') {
  const problems = lintAll();
  for (const p of problems) console.log(`FAIL ${p.site}/${p.agent} [${p.rule}] ${p.message}`);
  const stale = staleAll(sitesDirOf(fileURLToPath(new URL('../../', import.meta.url))));
  for (const s of stale) console.log(`FAIL [versions-stale] ${s}`);
  const count = problems.length + stale.length;
  console.log(count ? `${count} prompt problem(s).` : 'prompts ok: every agent has a complete header, variables match, no {{...}}, no profile vocabulary, prompt-versions.json is current.');
  process.exit(count ? 1 : 0);
} else if (command === 'budgets') {
  const budgets = JSON.parse(readFileSync(fileURLToPath(new URL('./sets/budgets.json', import.meta.url)), 'utf8'));
  let over = 0;
  console.log(`size of each prompt (tokens are about chars / ${budgets.charsPerToken}, an estimate; own = what we wrote, full = with the shared rules expanded)`);
  for (const r of budgetRows(budgets)) {
    const doc = r.docTokens === null ? 'no documented budget' : `documented ${r.docTokens}, own is ${(r.ownTokens / r.docTokens).toFixed(1)}x`;
    const ceiling = r.ceilingExpandedChars === null ? 'no ceiling set' : r.expandedChars <= r.ceilingExpandedChars ? `under ceiling ${r.ceilingExpandedChars}` : (over += 1, `OVER ceiling ${r.ceilingExpandedChars}`);
    console.log(`${r.key.padEnd(28)} own ${r.ownChars} chars (~${r.ownTokens} tokens), full ${r.expandedChars} chars (~${r.expandedTokens} tokens); ${doc}; ${ceiling}`);
  }
  process.exit(over ? 1 : 0);
} else if (command === 'docs-blocks') {
  console.log(blocksAsMarkdown());
} else if (command === 'docs-check') {
  const file = process.argv[3] ?? fileURLToPath(new URL('../../docs/prompts.md', import.meta.url));
  if (!existsSync(file)) {
    console.log(`${file} is not in this checkout (docs/ is private); nothing to compare.`);
    process.exit(0);
  }
  const problems = compareDocs(readFileSync(file, 'utf8'));
  for (const problem of problems) console.log(`FAIL ${problem}`);
  console.log(problems.length ? `${problems.length} prompt block(s) in the document differ from the HOCON.` : 'prompts.md holds every HOCON prompt exactly.');
  process.exit(problems.length ? 1 : 0);
} else {
  console.error('usage: node tests/evals/prompts.mjs lint|budgets|docs-blocks|docs-check [file]');
  process.exit(2);
}
