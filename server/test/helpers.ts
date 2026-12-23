import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OrbiteConfig } from '../src/config.ts'

export const COMPTE = 'alex@exemple.test'

/** Une config de test : aucun bloc, aucune interface construite, données dans un dossier temporaire. */
export function testConfig(over: Partial<OrbiteConfig> = {}): OrbiteConfig {
  const tmp = mkdtempSync(join(tmpdir(), 'orbite-test-'))
  return {
    allowedUsers: [COMPTE],
    port: 0,
    dev: false,
    blocsDir: join(tmp, 'blocs-vides'),
    webDir: join(tmp, 'web-absent'),
    dataDir: join(tmp, 'data'),
    serverName: 'serveur-test',
    allowedOrigins: [],
    blocs: {},
    push: { subject: 'https://orbite.invalid' },
    ...over,
  }
}
