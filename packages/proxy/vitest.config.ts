// Line-coverage floor for the model proxy (docs/testing.md 13A: proxy 85, "limits"). `npm run test:coverage -w @shapeshift/proxy`
// runs the suite with coverage and fails under the floor; a plain `npm test` does not measure. A floor is never lowered to go
// green. The number is a test setting, not a runtime value, so it lives here and in docs/config-and-thresholds.md (R9; the user
// approved this on 2026-12-22).
// Checked 2026-12-22 (vitest 4.1.12): one small test file gave `ERROR: Coverage for lines (50.76%) does not meet global threshold (85%)`;
// the whole suite measured 99.2% (903 of 910 lines).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reportOnFailure: true, // a red test must not hide the numbers
      include: ['src/**/*.ts', 'functions/**/*.ts'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: { lines: 85 },
    },
  },
});
