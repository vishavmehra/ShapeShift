// ESLint flat config. Import boundaries from docs/architecture.md §4.3 (fitness function §17).
// The rules are proven by tools/test/lint-boundaries.test.mjs, which runs in `npm run check`.
import { builtinModules } from 'node:module';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const TS = ['packages/**/*.ts', 'tests/**/*.ts'];

// Engine module folders under packages/core/src (architecture.md §4.2).
const ENGINE = 'input|output|steward|derive|layout|flow|data|compile|audit|text|cruse|ports|vault|obs|migrate';
const builtins = builtinModules.filter((m) => !m.startsWith('_'));

// Each entry is a no-restricted-imports `regex` pattern. The same list also feeds a
// no-restricted-syntax selector so `await import(...)` cannot bypass the rule.
const RUNTIME = {
  regex: '(^|/)runtime(/|$)',
  message: 'Only packages/core/src/ports/** may import the reference runtime (architecture.md §4.3, R1).',
};
const CORE_ONLY = [
  { regex: '^node:', message: 'packages/core runs in the browser: no Node-only APIs (CLAUDE.md §3).' },
  { regex: `^(${builtins.join('|')})$`, message: 'packages/core runs in the browser: no Node builtins (CLAUDE.md §3).' },
  { regex: '^(react|react-dom|preact|vue|svelte)(/|$)', message: 'No UI framework in packages/core (CLAUDE.md §3 rule 2).' },
  { regex: '^@shapeshift/(cli|proxy)(/|$)|(^|/)(cli|proxy)/(src|dist)(/|$)', message: 'packages/core must not import cli or proxy (CLAUDE.md §3).' },
];
const CATALOG = {
  regex: `^(\\.\\./)+(${ENGINE})(/|$)`,
  message: 'catalog imports nothing from the engine (architecture.md §4.3).',
};
const CLI = {
  regex: '^@shapeshift/core/(input|output|ports)(/|$)|(^|/)core/src/(input|output|ports)(/|$)',
  message: 'CLI may import engine core but not input, output or ports (architecture.md §4.3).',
};

const dynamicImport = ({ regex, message }) => ({
  selector: `ImportExpression > Literal.source[value=/${regex.replaceAll('/', '\\x2f')}/]`,
  message,
});
const imports = (patterns) => ({
  'no-restricted-imports': ['error', { patterns }],
  'no-restricted-syntax': ['error', ...patterns.map(dynamicImport)],
});

// Pure modules (architecture.md §4.3): no network or DOM access.
const PURE = [
  'packages/core/src/derive/**/*.ts',
  'packages/core/src/layout/solver{.ts,/**/*.ts}',
  'packages/core/src/compile/invariants/**/*.ts',
  'packages/core/src/text/placeholders{.ts,/**/*.ts}',
  'packages/core/src/flow/reducer{.ts,/**/*.ts}',
];
const pureGlobals = ['fetch', 'document', 'window'].map((name) => ({
  name,
  message: `Pure module: no ${name} (architecture.md §4.3). Do the side effect in ports/ or input/.`,
}));

// The engine must not reach the network, a worker or browser storage (security-2026-12-21b S1).
// tools/check-core-surface.mjs searches the same names as text in the sources and the bundle and
// has no exceptions, so an adapter folder exempted here must be exempted there too, with a reason.
const CORE_IO = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'importScripts', 'localStorage', 'sessionStorage'];
const coreGlobals = CORE_IO.map((name) => ({
  name,
  message: `Core must not use ${name} (S1, D-104a): no network, worker or browser storage in the engine.`,
}));
const coreProperties = [
  { object: 'document', property: 'cookie', message: 'Core must not touch cookies (S1).' },
  { object: 'navigator', property: 'sendBeacon', message: 'Core must not send beacons (S1).' },
];

export default defineConfig([
  { ignores: ['**/dist/**', '**/node_modules/**', 'coverage/**', '.cache/**', 'sites/**', 'docs/**', 'scratchpad/**', '**/.remember/**'] },
  { files: TS, extends: [tseslint.configs.recommended], rules: imports([RUNTIME]) },
  { files: ['packages/core/src/**/*.ts'], rules: imports([RUNTIME, ...CORE_ONLY]) },
  { files: ['packages/core/src/catalog/**/*.ts'], rules: imports([RUNTIME, ...CORE_ONLY, CATALOG]) },
  { files: ['packages/core/src/ports/**/*.ts'], rules: imports(CORE_ONLY) },
  { files: ['packages/cli/src/**/*.ts'], rules: imports([RUNTIME, CLI]) },
  {
    files: ['packages/core/src/**/*.ts'],
    rules: { 'no-restricted-globals': ['error', ...coreGlobals], 'no-restricted-properties': ['error', ...coreProperties] },
  },
  // After the core-wide block: a pure module gets its own list, so it repeats the core names.
  { files: PURE, rules: { 'no-restricted-globals': ['error', ...coreGlobals, ...pureGlobals] } },
  {
    // CLAUDE.md §4.1: no default exports, except custom element registration files.
    files: ['packages/*/src/**/*.ts'],
    ignores: ['packages/core/src/catalog/ss-*.ts'],
    rules: {
      'no-restricted-exports': [
        'error',
        { restrictDefaultExports: { direct: true, named: true, defaultFrom: true, namedFrom: true, namespaceFrom: true } },
      ],
    },
  },
]);
