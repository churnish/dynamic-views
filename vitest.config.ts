import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    setupFiles: ['./tests/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      // Source only: without this, test helpers, mocks and version-bump.mjs count toward the totals.
      include: ['src/**/*.ts', 'main.ts'],
      // Ratchet baseline, set just under the measured numbers (86.7 stmts / 81.58 branch / 87.65 funcs / 88.04 lines, 2026-12-04) so coverage can only go up. A threshold the suite never meets makes `npm run test:coverage` always fail, and a gate that cannot pass teaches contributors to ignore the command. Raise these as coverage improves. Note CI runs `npm test`, not this script, so the gate is local-only until test.yml calls it.
      thresholds: {
        branches: 81,
        functions: 87,
        lines: 88,
        statements: 86,
      },
    },
  },
  resolve: {
    alias: {
      obsidian: resolve(import.meta.dirname, './tests/__mocks__/obsidian.ts'),
    },
  },
});
