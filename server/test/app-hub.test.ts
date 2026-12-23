import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.ts'
import { COMPTE, testConfig } from './helpers.ts'

const fixtures = fileURLToPath(new URL('./fixtures/blocs', import.meta.url))
const H = { 'tailscale-user-login': COMPTE }

function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: H })
  const got: any[] = []
  ws.on('message', (raw) => got.push(JSON.parse(String(raw))))
  const open = new Promise<void>((r) => ws.on('open', () => r()))
  const until = async (pred: (m: any) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const m = got.find(pred)
      if (m) return m
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error('rien reçu')
  }
  return { ws, got, open, until, send: (m: unknown) => ws.send(JSON.stringify(m)) }
}

describe('buildApp : hub et blocs', () => {
  let app: FastifyInstance | undefined
  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it('/api/blocs liste les blocs, y compris celui en erreur', async () => {
    app = await buildApp(testConfig({ blocsDir: fixtures }))
    const list = (await app.inject({ url: '/api/blocs', headers: H })).json()
    expect(list.find((b: any) => b.name === 'boom')).toMatchObject({ status: 'error', error: 'kaboom' })
    expect(list.find((b: any) => b.name === 'ok')).toMatchObject({ status: 'ok' })
  })

  it('le hub sert core:blocs, core:atoi, core:host et les sujets des blocs', async () => {
    app = await buildApp(testConfig({ blocsDir: fixtures }))
    await app.listen({ host: '127.0.0.1', port: 0 })
    const c = client((app.server.address() as any).port)
    await c.open
    for (const topic of ['core:blocs', 'core:atoi', 'core:host', 'ok:valeur']) c.send({ t: 'sub', topic })
    expect((await c.until((m) => m.topic === 'core:atoi')).data).toMatchObject([{ id: 'ok:bonjour', bloc: 'ok' }])
    expect((await c.until((m) => m.topic === 'core:blocs')).data.map((b: any) => b.name)).toContain('ok')
    expect((await c.until((m) => m.topic === 'core:host')).data).toMatchObject({ name: 'serveur-test' })
    expect((await c.until((m) => m.topic === 'ok:valeur')).data).toEqual({ v: 42, reglage: null })
    c.send({ t: 'act', id: 9, topic: 'ok', action: 'double', data: { n: 5 } })
    expect(await c.until((m) => m.t === 'res')).toEqual({ t: 'res', id: 9, ok: true, data: 10 })
    c.ws.close()
  })

  it('un nouvel élément « À toi » ask ou fault émet notify (une fois) ; le cœur n’a plus de Web Push à lui', async () => {
    app = await buildApp(testConfig())
    const got: any[] = []
    app.orbite.events.on('notify', (n) => got.push(n))
    app.orbite.atoi.set('claude', 'crm', { title: 'claude-crm attend ta permission', detail: 'Claude veut lancer npm test.', severity: 'ask', href: '#/s/claude/claude-crm' })
    app.orbite.atoi.set('claude', 'crm', { title: 'claude-crm attend ta permission', detail: 'Claude veut lancer npm test.', severity: 'ask', href: '#/s/claude/claude-crm' })
    app.orbite.atoi.set('serveur', 'charge', { title: 'Charge élevée', severity: 'caution' })
    expect(got).toEqual([
      { title: 'claude-crm attend ta permission', body: 'Claude veut lancer npm test.', href: '#/s/claude/claude-crm', tag: 'atoi:claude:crm' },
    ])
    for (const url of ['/api/push/key', '/api/push/test']) {
      expect((await app.inject({ method: url.endsWith('key') ? 'GET' : 'POST', url, headers: H })).statusCode).toBe(404)
    }
    expect((app.orbite as any).push).toBeUndefined()
  })
})
