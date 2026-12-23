import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Ruling 2 : les tests serveur des blocs (blocs/*/server/test) passent par ce même `npm test -w server`.
const repo = fileURLToPath(new URL('..', import.meta.url))

export default defineConfig({
  test: {
    dir: repo,
    include: ['server/test/**/*.test.ts', 'blocs/*/server/test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15000,
    hookTimeout: 15000,
  },
})
