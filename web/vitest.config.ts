import { fileURLToPath } from 'node:url'
import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

// Ruling 2 : les tests web des blocs (blocs/*/web/test) passent par ce même `npm test -w web`.
const repo = fileURLToPath(new URL('..', import.meta.url))

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      dir: repo,
      include: ['web/src/**/*.test.{ts,tsx}', 'web/test/**/*.test.{ts,tsx}', 'blocs/*/web/test/**/*.test.{ts,tsx}'],
      environment: 'jsdom',
      setupFiles: [fileURLToPath(new URL('./src/test/setup.ts', import.meta.url))],
      passWithNoTests: false,
    },
  }),
)
