import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { Atoi } from '../src/atoi.ts'
import { loadBlocs } from '../src/blocs.ts'
import { Hub } from '../src/hub.ts'
import { makeRun } from '../src/run.ts'
import { FakeSocket, tick } from './fakesocket.ts'
import { testConfig } from './helpers.ts'

const fixtures = fileURLToPath(new URL('./fixtures/blocs', import.meta.url))

async function load(over = {}) {
  const hub = new Hub()
  const atoi = new Atoi((l) => hub.publish('core:atoi', l))
  const app = Fastify()
  const config = testConfig(over)
  const logs: string[] = []
  const list = await loadBlocs(fixtures, {
    hub,
    app,
    config,
    atoi,
    events: new EventEmitter(),
    run: makeRun(),
    log: (bloc, msg) => logs.push(`${bloc}: ${msg}`),
  })
  return { hub, atoi, app, config, list, logs }
}

describe('loadBlocs', () => {
  it('un bloc qui plante est en erreur, les autres chargent quand même', async () => {
    const { list } = await load()
    const by = Object.fromEntries(list.map((b) => [b.name, b]))
    expect(by.boom).toMatchObject({ status: 'error', error: 'kaboom', title: 'Bloc qui plante' })
    expect(by.ok).toMatchObject({ status: 'ok', title: 'Bloc OK', icon: 'spark', order: 2, server: true })
    expect(by.webseul).toMatchObject({ status: 'ok', server: false })
    expect(list.find((b) => b.name === 'pasdefiche')).toBeUndefined()
  })

  it('trie par ordre puis par nom', async () => {
    const { list } = await load()
    expect(list.map((b) => b.name)).toEqual(['boom', 'ok', 'fouineur', 'off', 'webseul'])
  })

  it("un bloc éteint (fiche ou config) n'est pas chargé", async () => {
    const { list } = await load({ blocs: { webseul: { enabled: false } } })
    const by = Object.fromEntries(list.map((b) => [b.name, b]))
    expect(by.off.status).toBe('disabled')
    expect(by.webseul.status).toBe('disabled')
  })

  it('la config peut allumer un bloc éteint par sa fiche', async () => {
    const { list } = await load({ blocs: { off: { enabled: true } } })
    expect(list.find((b) => b.name === 'off')).toMatchObject({ status: 'error', error: 'ne doit jamais être chargé' })
  })

  it('un bloc ne publie que sous son préfixe', async () => {
    const { list, hub } = await load()
    expect(list.find((b) => b.name === 'fouineur')).toMatchObject({ status: 'error' })
    expect(list.find((b) => b.name === 'fouineur')!.error).toMatch(/préfixe/)
    const s = new FakeSocket()
    hub.attach(s, 'alex')
    s.client({ t: 'sub', topic: 'ok:valeur' })
    await tick()
    expect(s.msgs('ok:valeur')[0].data).toEqual({ v: 42, reglage: null })
  })

  it("ce qu'un bloc en erreur avait enregistré est retiré", async () => {
    const { hub, atoi } = await load()
    expect(atoi.list().map((e) => e.id)).toEqual(['ok:bonjour'])
    const s = new FakeSocket()
    hub.attach(s, 'alex')
    s.client({ t: 'sub', topic: 'boom:x' })
    await tick()
    expect(s.msgs('boom:x')).toEqual([])
  })

  it('le contexte : blocConfig, dataDir créé, routes, actions', async () => {
    const { app, hub, config } = await load({ blocs: { ok: { reglage: 'oui' } } })
    const res = await app.inject({ url: '/api/b/ok/ping' })
    expect(res.json()).toEqual({ pong: true, dataDir: join(config.dataDir, 'ok') })
    expect(existsSync(join(config.dataDir, 'ok'))).toBe(true)
    const s = new FakeSocket()
    hub.attach(s, 'alex')
    s.client({ t: 'sub', topic: 'ok:valeur' })
    s.client({ t: 'act', id: 1, topic: 'ok', action: 'double', data: { n: 4 } })
    await tick()
    expect(s.msgs('ok:valeur')[0].data.reglage).toBe('oui')
    expect(s.sent.find((m) => m.t === 'res')).toEqual({ t: 'res', id: 1, ok: true, data: 8 })
  })

  it('un dossier blocs/core est refusé (nom réservé au cœur)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbite-test-blocs-'))
    mkdirSync(join(dir, 'core', 'server'), { recursive: true })
    writeFileSync(join(dir, 'core', 'bloc.json'), JSON.stringify({ name: 'core', title: 'Faux cœur' }))
    writeFileSync(join(dir, 'core', 'server', 'index.ts'), "export function register(ctx) { ctx.hub.publish('core:atoi', ['pirate']) }\n")
    const hub = new Hub()
    const config = testConfig()
    const list = await loadBlocs(dir, {
      hub,
      app: Fastify(),
      config,
      atoi: new Atoi(() => {}),
      events: new EventEmitter(),
      run: makeRun(),
      log: () => {},
    })
    expect(list).toEqual([expect.objectContaining({ name: 'core', status: 'error' })])
    expect(list[0].error).toMatch(/réservé/)
    const s = new FakeSocket()
    hub.attach(s, 'alex')
    s.client({ t: 'sub', topic: 'core:atoi' })
    await tick()
    expect(s.msgs('core:atoi')).toEqual([])
  })
})
