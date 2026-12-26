// Line-coverage floors for the engine (docs/testing.md 13A). `npm run test:coverage -w @shapeshift/core` runs the suite with
// coverage and fails when a folder is under its floor; a plain `npm test` does not measure. A floor is never lowered to go
// green: a folder under it is reported with its real number and its owner. The numbers are test settings, not runtime
// values, so they live here and in docs/config-and-thresholds.md (R9; the user approved this on 2026-12-22).
//   flow/ 95        reducer and guards: the state every screen rests on
//   compile/invariants 95   harm prevention
//   layout/solver 90        fit and stability
//   text/placeholders 95    fidelity
//   input/ 80               selection safety
// ports/ is covered by the e2e suites and catalog/ by the component suites, so neither has a line floor here.
// Checked 2026-12-22 (vitest 4.1.12): each glob key below gathers its files into one line figure, and a run of one small test file
// printed `ERROR: Coverage for lines (0%) does not meet "src/flow/**" threshold (95%)` for every key. Measured on the full suite
// that day: flow 99.6, invariants 100, solver 100, placeholders 100, input 83.2 (some test files were red from other work in progress).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reportOnFailure: true, // a red test must not hide the numbers (checked: the summary is printed on a red run)
      include: ['src/flow/**/*.ts', 'src/compile/invariants/**/*.ts', 'src/layout/solver*.ts', 'src/text/placeholders*.ts', 'src/input/**/*.ts'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: {
        'src/flow/**': { lines: 95 },
        'src/compile/invariants/**': { lines: 95 },
        'src/layout/solver*.ts': { lines: 90 },
        'src/text/placeholders*.ts': { lines: 95 },
        'src/input/**': { lines: 80 },
      },
    },
  },
});
