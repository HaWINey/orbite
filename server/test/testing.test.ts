import { afterEach, describe, expect, it } from 'vitest'
import { makeTestContext, type TestContext } from '../src/testing.ts'

describe('makeTestContext', () => {
  let t: TestContext
  afterEach(() => t?.close())

  it('websocket: true enregistre @fastify/websocket (comme le vrai cœur) avant le bloc', async () => {
    t = makeTestContext('essai', { websocket: true })
    await t.ready
    t.ctx.app.get('/b/essai/ws', { websocket: true }, (socket) => socket.close())
    await t.app.ready()
    expect(t.app.websocketServer).toBeTruthy()
  })

  it('sans websocket, ready est déjà prêt', async () => {
    t = makeTestContext('essai')
    await t.ready
    expect((t.app as any).websocketServer).toBeUndefined()
  })

  it('ctx.fetch et ctx.now : simulables, sinon ceux de Node', async () => {
    const calls: string[] = []
    t = makeTestContext('essai', { fetch: (async (u: string) => (calls.push(String(u)), new Response('ok'))) as any, now: () => 42 })
    expect(await (await t.ctx.fetch('http://x/y')).text()).toBe('ok')
    expect(calls).toEqual(['http://x/y'])
    expect(t.ctx.now()).toBe(42)
    const u = makeTestContext('autre')
    expect(u.ctx.fetch).toBe(globalThis.fetch)
    expect(Math.abs(u.ctx.now() - Date.now())).toBeLessThan(1000)
    await u.close()
  })
})
