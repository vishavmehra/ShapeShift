// The unit-test conventions of docs/testing.md 3.1 that a parser can see (gap T-557), for tools/check-test-literals.mjs:
//   "No network"                    a unit test opens no socket of its own: new WebSocket / XMLHttpRequest / EventSource, the node http(s) client, net.connect,
//                                   dns lookups, or fetch() of an absolute URL that is not this machine. (A fake `fetch` that is passed in is not seen, and is fine.)
//   "No timers without fake timers" a unit test does not wait in real time: setTimeout with a literal delay of MIN_SLEEP_MS or more, in a file that never installs
//                                   fake timers. A file that does install them may still hold a real wait (the proxy's total-budget test captures the real
//                                   setTimeout on purpose), so it is not looked at. A 0 to 9 ms setTimeout is a yield to the event loop, not a wait.
// It reads the syntax tree, so the same words in a string (a fixture for a guard) or a comment are not hits. A heuristic, not a proof: the list of what exists
// today is the baseline in tools/test-literals-baseline.json, and it only shrinks. Returns { label, index } for each hit; the text is never copied out (R13).
import { createRequire } from 'node:module';

const ts = createRequire(import.meta.url)('typescript');

export const MIN_SLEEP_MS = 10;
export const UNIT_TEST_FILE = /\.test\.(?:ts|mjs)$/;
const FAKE_TIMERS = /\b(?:useFakeTimers|FakeTimers|mock\.timers)\b/;
const NETWORK_CONSTRUCTORS = new Set(['WebSocket', 'XMLHttpRequest', 'EventSource']);
// A Map: `constructor.includes(...)` on a plain object would find Object's own members.
const NODE_CLIENTS = new Map([['http', ['request', 'get']], ['https', ['request', 'get']], ['net', ['connect', 'createConnection']], ['dns', ['lookup', 'resolve', 'resolve4', 'resolve6']]]);
const LOCAL_URL = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?#]|$)/i;
const ABSOLUTE_URL = /^https?:\/\//i;

const nameOf = (callee) => (ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null);

/** The delay of a setTimeout call when it is a number, or `<expression> + <number>` (the number added), else null. */
function literalDelay(call) {
  const last = call.arguments[call.arguments.length - 1];
  if (call.arguments.length < 2 || last === undefined) return null;
  const number = ts.isNumericLiteral(last) ? last : ts.isBinaryExpression(last) && last.operatorToken.kind === ts.SyntaxKind.PlusToken && ts.isNumericLiteral(last.right) ? last.right : null;
  return number === null ? null : Number(number.text.replaceAll('_', ''));
}

/** The hits of one unit-test file, from its code (comments already blanked by the caller; `file` picks the dialect). */
export function conventionHits(text, file) {
  const hits = [];
  const fake = FAKE_TIMERS.test(text);
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /\.tsx?$/i.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const add = (node, label) => hits.push({ label, index: node.getStart(sf) });
  const stack = [sf]; // iterative, like tools/lib/static-scan.mjs
  while (stack.length > 0) {
    const node = stack.pop();
    ts.forEachChild(node, (child) => void stack.push(child));
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && NETWORK_CONSTRUCTORS.has(node.expression.text)) add(node, `network new ${node.expression.text}`);
    if (!ts.isCallExpression(node)) continue;
    const callee = node.expression;
    const name = nameOf(callee);
    if (name === 'setTimeout' && !fake) {
      const delay = literalDelay(node);
      if (delay !== null && delay >= MIN_SLEEP_MS) add(node, `real-sleep setTimeout(${delay})`);
    }
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && NODE_CLIENTS.get(callee.expression.text)?.includes(name)) add(node, `network ${callee.expression.text}.${name}`);
    const first = node.arguments[0];
    if (name === 'fetch' && first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) && ABSOLUTE_URL.test(first.text) && !LOCAL_URL.test(first.text)) add(node, 'network fetch(external URL)');
  }
  return hits;
}
