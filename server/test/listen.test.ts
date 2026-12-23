import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { request } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.ts'
import { listenOrbite, socketPath } from '../src/listen.ts'
import { COMPTE, testConfig } from './helpers.ts'

let app: FastifyInstance | undefined
afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('listenOrbite', () => {
  it("hors dev : socket Unix réservé à l’utilisateur (0600), aucun port TCP", async () => {
    const cfg = testConfig({ dev: false, port: 0 })
    app = await buildApp(cfg)
    const where = await listenOrbite(app, cfg)
    const addr = app.server.address()
    expect(typeof addr).toBe('string')
    expect(addr).toBe(socketPath(cfg))
    expect(where).toBe(`unix:${join(cfg.dataDir, 'orbite.sock')}`)
    expect(statSync(socketPath(cfg)).mode & 0o777).toBe(0o600)
    const code = await new Promise<number>((resolve, reject) => {
      const req = request({ socketPath: socketPath(cfg), path: '/api/blocs', headers: { 'Tailscale-User-Login': COMPTE } }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', reject)
      req.end()
    })
    expect(code).toBe(200)
  })

  it('remplace un vieux socket laissé par un arrêt brutal', async () => {
    const cfg = testConfig({ dev: false })
    mkdirSync(cfg.dataDir, { recursive: true })
    writeFileSync(socketPath(cfg), '')
    app = await buildApp(cfg)
    await listenOrbite(app, cfg)
    expect(app.server.address()).toBe(socketPath(cfg))
  })

  it('en dev (ORBITE_DEV=1) : 127.0.0.1 seulement', async () => {
    const cfg = testConfig({ dev: true, port: 0 })
    app = await buildApp(cfg)
    await listenOrbite(app, cfg)
    const addr = app.server.address()
    expect(addr && typeof addr === 'object' && addr.address).toBe('127.0.0.1')
  })
})
