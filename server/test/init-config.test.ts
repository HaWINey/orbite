import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { allowedFromStatus, initConfig } from '../src/init-config.ts'

const status = {
  Self: { UserID: 42 },
  User: { '42': { LoginName: 'proprio@exemple.test' }, '7': { LoginName: 'autre@exemple.test' } },
}

describe('allowedFromStatus', () => {
  it('prend le LoginName du compte de cette machine', () => {
    expect(allowedFromStatus(status)).toEqual(['proprio@exemple.test'])
  })
  it('refuse un statut sans compte', () => {
    expect(() => allowedFromStatus({ Self: {}, User: {} })).toThrow(/compte Tailscale/)
  })
})

describe('initConfig', () => {
  it('écrit la config seulement si elle manque', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbite-init-'))
    const file = join(dir, 'config.json')
    expect(initConfig(file, () => status)).toBe(true)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ allowedUsers: ['proprio@exemple.test'], port: 7710 })
    writeFileSync(file, '{"allowedUsers":["x"],"port":1}')
    expect(initConfig(file, () => status)).toBe(false)
    expect(JSON.parse(readFileSync(file, 'utf8')).port).toBe(1)
  })
})
