import { afterEach, describe, expect, it } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { register } from '../index.ts'

describe('bloc exemple (serveur)', () => {
  let t: TestContext
  afterEach(() => t?.close())

  it('publie un compteur qui avance', async () => {
    t = makeTestContext('exemple', { blocConfig: { intervalle: 10 } })
    await register(t.ctx)
    const c = t.client()
    c.sub('exemple:compteur')
    await tick(1)
    const n0 = c.value('exemple:compteur').n // 0, ou déjà 1 si la machine est chargée
    expect(n0).toBeLessThanOrEqual(1)
    await tick(60)
    expect(c.value('exemple:compteur').n).toBeGreaterThan(n0)
  })

  it('remet le compteur à zéro par une action', async () => {
    t = makeTestContext('exemple', { blocConfig: { intervalle: 10, depart: 100 } })
    await register(t.ctx)
    const c = t.client()
    c.sub('exemple:compteur')
    await tick(30)
    expect(c.value('exemple:compteur').n).toBeGreaterThanOrEqual(100)
    expect(await c.act('exemple', 'reset')).toEqual({ n: 0 })
    expect(c.value('exemple:compteur').n).toBeLessThan(5)
  })

  it('signale un élément « À toi » puis l’efface', async () => {
    t = makeTestContext('exemple', { blocConfig: { intervalle: 1000 } })
    await register(t.ctx)
    const c = t.client()
    await c.act('exemple', 'signaler')
    expect(t.atoi()).toMatchObject([
      { id: 'exemple:demo', severity: 'ask', bloc: 'exemple' },
    ])
    expect(t.atoi()[0].actions?.[0]).toEqual({ label: 'Effacer', topic: 'exemple', action: 'effacer', primary: true })
    expect(t.notices).toEqual([{ title: 'Exemple', body: 'Le compteur veut ton attention.', href: '#/', tag: 'exemple' }])
    await c.act('exemple', 'effacer')
    expect(t.atoi()).toEqual([])
  })

  it('répond aussi en HTTP sous /api/b/exemple/', async () => {
    t = makeTestContext('exemple', { blocConfig: { intervalle: 1000, depart: 7 } })
    await register(t.ctx)
    expect((await t.app.inject({ url: '/api/b/exemple/compteur' })).json()).toEqual({ n: 7 })
  })
})
