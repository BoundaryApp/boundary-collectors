import { defineConfig } from 'vitest/config';

// Tests import each package's TypeScript source through the `boundarylabs-source` export
// condition, so they run without a build. The rest of each list is Vite's default.
export default defineConfig({
  resolve: { conditions: ['boundarylabs-source', 'module', 'browser', 'development|production'] },
  ssr: { resolve: { conditions: ['boundarylabs-source', 'module', 'node', 'development|production'] } },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'scripts/**/*.test.ts'],
  },
});
