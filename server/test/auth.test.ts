import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import type { FastifyInstance } from 'fastify'
import { checkOrigin, checkTailscale } from '../src/auth.ts'
import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { COMPTE, testConfig } from './helpers.ts'

describe('checkTailscale', () => {
  it('accepte le compte autorisé', () => {
    expect(checkTailscale({ 'tailscale-user-login': COMPTE }, testConfig())).toEqual({ ok: true, user: COMPTE })
  })
  it('refuse un autre compte', () => {
    expect(checkTailscale({ 'tailscale-user-login': 'intrus@exemple.test' }, testConfig())).toEqual({ ok: false })
  })
  it("refuse sans l'en-tête", () => {
    expect(checkTailscale({}, testConfig())).toEqual({ ok: false })
  })
  it('refuse un en-tête répété', () => {
    expect(checkTailscale({ 'tailscale-user-login': [COMPTE, COMPTE] }, testConfig())).toEqual({ ok: false })
  })
  it('accepte tout en mode dev', () => {
    expect(checkTailscale({}, testConfig({ dev: true }))).toEqual({ ok: true, user: 'dev' })
  })
})

describe('checkOrigin', () => {
  const cfg = testConfig()
  it('accepte une requête sans Origin (navigation, curl)', () => {
    expect(checkOrigin({ host: 'a.ts.net:4443' }, cfg)).toBe(true)
  })
  it('accepte la même origine', () => {
    expect(checkOrigin({ host: 'a.ts.net:4443', origin: 'https://a.ts.net:4443' }, cfg)).toBe(true)
  })
  it("accepte l'hôte transmis par le mandataire", () => {
    expect(checkOrigin({ host: '127.0.0.1:7710', 'x-forwarded-host': 'a.ts.net:4443', origin: 'https://a.ts.net:4443' }, cfg)).toBe(true)
  })
  it('refuse une autre origine (détournement de WebSocket)', () => {
    expect(checkOrigin({ host: 'a.ts.net:4443', origin: 'https://mechant.example' }, cfg)).toBe(false)
  })
  it('accepte une origine listée dans la config', () => {
    expect(checkOrigin({ host: 'x', origin: 'https://ok.example' }, testConfig({ allowedOrigins: ['https://ok.example'] }))).toBe(true)
  })
})

describe('loadConfig', () => {
  it('lit le fichier et complète les valeurs par défaut', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbite-cfg-'))
    const file = join(dir, 'config.json')
    writeFileSync(file, JSON.stringify({ allowedUsers: [COMPTE], blocs: { exemple: { enabled: true } } }))
    const cfg = loadConfig(file)
    expect(cfg.allowedUsers).toEqual([COMPTE])
    expect(cfg.port).toBe(7710)
    expect(cfg.blocs.exemple).toEqual({ enabled: true })
    expect(cfg.blocsDir.endsWith('/blocs')).toBe(true)
    expect(cfg.webDir.endsWith('/web/dist')).toBe(true)
  })
  it('sans fichier, personne n’entre', () => {
    const cfg = loadConfig('/nulle/part/config.json')
    expect(cfg.allowedUsers).toEqual([])
  })
})

describe('buildApp : accès', () => {
  let app: FastifyInstance | undefined
  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it('GET / sans en-tête → 403', async () => {
    app = await buildApp(testConfig())
    const res = await app.inject({ method: 'GET', url: '/' })
    expect(res.statusCode).toBe(403)
    expect(res.body).toContain('Accès réservé aux comptes Tailscale autorisés.')
  })

  it('GET /api/blocs avec le bon en-tête → 200', async () => {
    app = await buildApp(testConfig())
    const res = await app.inject({ method: 'GET', url: '/api/blocs', headers: { 'tailscale-user-login': COMPTE } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual([])
  })

  it("GET /api/blocs d'un autre compte → 403", async () => {
    app = await buildApp(testConfig())
    const res = await app.inject({ method: 'GET', url: '/api/blocs', headers: { 'tailscale-user-login': 'intrus@exemple.test' } })
    expect(res.statusCode).toBe(403)
  })

  it('ouverture WebSocket /ws sans en-tête → 403 (inject)', async () => {
    app = await buildApp(testConfig())
    const res = await app.inject({ method: 'GET', url: '/ws', headers: { upgrade: 'websocket', connection: 'Upgrade' } })
    expect(res.statusCode).toBe(403)
  })

  it('vraie ouverture WebSocket : refusée sans en-tête, acceptée avec', async () => {
    app = await buildApp(testConfig())
    await app.listen({ host: '127.0.0.1', port: 0 })
    const port = (app.server.address() as { port: number }).port
    const refused = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0))
      ws.on('open', () => resolve(101))
      ws.on('error', () => {})
    })
    expect(refused).toBe(403)
    const accepted = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { 'tailscale-user-login': COMPTE } })
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0))
      ws.on('open', () => {
        ws.close()
        resolve(101)
      })
      ws.on('error', () => {})
    })
    expect(accepted).toBe(101)
  })

  it("WebSocket d'une autre origine → 403 même avec le bon compte", async () => {
    app = await buildApp(testConfig())
    await app.listen({ host: '127.0.0.1', port: 0 })
    const port = (app.server.address() as { port: number }).port
    const code = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
        headers: { 'tailscale-user-login': COMPTE },
        origin: 'https://mechant.example',
      })
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0))
      ws.on('open', () => resolve(101))
      ws.on('error', () => {})
    })
    expect(code).toBe(403)
  })

  it("sert l'interface et replie les routes inconnues vers index.html", async () => {
    const web = mkdtempSync(join(tmpdir(), 'orbite-web-'))
    writeFileSync(join(web, 'index.html'), '<p>Orbite</p>')
    app = await buildApp(testConfig({ webDir: web }))
    const h = { 'tailscale-user-login': COMPTE }
    expect((await app.inject({ url: '/', headers: h })).body).toContain('Orbite')
    expect((await app.inject({ url: '/s/term/x', headers: h })).body).toContain('Orbite')
    expect((await app.inject({ url: '/api/inconnue', headers: h })).statusCode).toBe(404)
  })

  it('sert aussi les fichiers ajoutés après le démarrage (npm run build sans redémarrer)', async () => {
    const web = mkdtempSync(join(tmpdir(), 'orbite-web-'))
    writeFileSync(join(web, 'index.html'), '<p>Orbite</p>')
    mkdirSync(join(web, 'assets'))
    app = await buildApp(testConfig({ webDir: web }))
    const h = { 'tailscale-user-login': COMPTE }
    writeFileSync(join(web, 'assets', 'index-neuf.js'), 'console.log("neuf")')
    const r = await app.inject({ url: '/assets/index-neuf.js', headers: h })
    expect(r.statusCode).toBe(200)
    expect(r.body).toContain('neuf')
    expect(r.headers['cache-control']).toContain('immutable')
    // Un fichier haché absent n'est jamais remplacé par index.html (sinon : page blanche silencieuse).
    expect((await app.inject({ url: '/assets/absent.js', headers: h })).statusCode).toBe(404)
    expect((await app.inject({ url: '/s/term/x', headers: h })).body).toContain('Orbite')
    expect((await app.inject({ url: '/../etc/passwd', headers: h })).body).not.toContain('root:')
  })
})
