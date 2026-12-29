import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    include: ['apps/*/test/**/*.test.ts', 'packages/*/test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/dist-module/**', 'archive/**'],
    testTimeout: 30000,
    hookTimeout: 30000,
    pool: 'forks'
  }
})
