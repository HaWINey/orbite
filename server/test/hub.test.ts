import { describe, expect, it } from 'vitest'
import { Hub } from '../src/hub.ts'
import { FakeSocket, tick } from './fakesocket.ts'

describe('Hub', () => {
  it("sub reçoit d'abord l'instantané de provide", async () => {
    const hub = new Hub()
    hub.provide('x', (topic) => ({ topic, v: 1 }))
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.client({ t: 'sub', topic: 'x' })
    await tick()
    expect(a.msgs()).toEqual([{ t: 'msg', topic: 'x', data: { topic: 'x', v: 1 } }])
  })

  it("publish n'envoie qu'aux abonnés du sujet exact", async () => {
    const hub = new Hub()
    const a = new FakeSocket()
    const b = new FakeSocket()
    hub.attach(a, 'alex')
    hub.attach(b, 'alex')
    a.client({ t: 'sub', topic: 'x' })
    b.client({ t: 'sub', topic: 'xy' })
    await tick()
    hub.publish('x', 1)
    expect(a.msgs('x').at(-1)).toEqual({ t: 'msg', topic: 'x', data: 1 })
    expect(b.msgs('x')).toEqual([])
  })

  it('publier deux fois la même valeur → un seul message', async () => {
    const hub = new Hub()
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.client({ t: 'sub', topic: 'x' })
    await tick()
    hub.publish('x', { n: 1 })
    hub.publish('x', { n: 1 })
    hub.publish('x', { n: 2 })
    expect(a.msgs('x').map((m) => m.data)).toEqual([{ n: 1 }, { n: 2 }])
  })

  it('sans provide, un nouvel abonné reçoit la dernière valeur publiée', async () => {
    const hub = new Hub()
    hub.publish('y', 'dernier')
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.client({ t: 'sub', topic: 'y' })
    await tick()
    expect(a.msgs('y')).toEqual([{ t: 'msg', topic: 'y', data: 'dernier' }])
  })

  it('le préfixe le plus long fournit le sujet', async () => {
    const hub = new Hub()
    hub.provide('docker:', () => 'large')
    hub.provide('docker:logs:', (t) => `logs de ${t.slice(12)}`)
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.client({ t: 'sub', topic: 'docker:logs:crm' })
    await tick()
    expect(a.msgs()[0].data).toBe('logs de crm')
  })

  it('unsub arrête les messages', async () => {
    const hub = new Hub()
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.client({ t: 'sub', topic: 'x' })
    await tick()
    a.client({ t: 'unsub', topic: 'x' })
    hub.publish('x', 5)
    expect(a.msgs('x')).toEqual([])
    expect(hub.watched('x')).toBe(0)
  })

  it('un act inconnu → action inconnue', async () => {
    const hub = new Hub()
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.client({ t: 'act', id: 7, topic: 'nope', action: 'zut', data: {} })
    await tick()
    expect(a.sent).toEqual([{ t: 'res', id: 7, ok: false, error: 'action inconnue' }])
  })

  it('un act connu → ok avec la donnée, et reçoit le compte', async () => {
    const hub = new Hub()
    let who = ''
    hub.onAction('calc', 'double', async (data: { n: number }, topic, user) => {
      who = `${topic}/${user}`
      return data.n * 2
    })
    const a = new FakeSocket()
    hub.attach(a, 'alex@x')
    a.client({ t: 'act', id: 1, topic: 'calc', action: 'double', data: { n: 21 } })
    await tick()
    expect(a.sent).toEqual([{ t: 'res', id: 1, ok: true, data: 42 }])
    expect(who).toBe('calc/alex@x')
  })

  it("une action qui lance une erreur → ok:false avec son message", async () => {
    const hub = new Hub()
    hub.onAction('calc', 'casse', async () => {
      throw new Error('Nom invalide')
    })
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.client({ t: 'act', id: 2, topic: 'calc', action: 'casse' })
    await tick()
    expect(a.sent).toEqual([{ t: 'res', id: 2, ok: false, error: 'Nom invalide' }])
  })

  it('ping → pong ; message illisible ignoré', async () => {
    const hub = new Hub()
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.emit('message', Buffer.from('{pas du json'))
    a.client({ t: 'ping' })
    await tick()
    expect(a.sent).toEqual([{ t: 'pong' }])
  })

  it('une socket fermée est oubliée', async () => {
    const hub = new Hub()
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.client({ t: 'sub', topic: 'x' })
    await tick()
    expect(hub.watched('x')).toBe(1)
    a.close()
    expect(hub.watched('x')).toBe(0)
    hub.publish('x', 1)
    expect(a.msgs('x')).toEqual([])
  })

  it('drop retire les fournisseurs et actions d’un préfixe', async () => {
    const hub = new Hub()
    hub.provide('b:x', () => 1)
    hub.onAction('b', 'go', async () => 1)
    hub.drop('b')
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.client({ t: 'act', id: 3, topic: 'b', action: 'go' })
    a.client({ t: 'sub', topic: 'b:x' })
    await tick()
    expect(a.sent).toEqual([{ t: 'res', id: 3, ok: false, error: 'action inconnue' }])
  })

  it("un abonné déjà branché reçoit la nouvelle valeur même si un autre l'a vue en instantané", async () => {
    const hub = new Hub()
    let etat = 1
    hub.provide('b:x', () => etat)
    const a = new FakeSocket()
    const b = new FakeSocket()
    hub.attach(a, 'alex')
    hub.attach(b, 'alex')
    a.client({ t: 'sub', topic: 'b:x' })
    await tick()
    etat = 2
    b.client({ t: 'sub', topic: 'b:x' })
    await tick()
    expect(b.msgs('b:x').map((m) => m.data)).toEqual([2])
    hub.publish('b:x', 2)
    expect(a.msgs('b:x').map((m) => m.data).at(-1)).toBe(2)
    expect(b.msgs('b:x').map((m) => m.data)).toEqual([2])
  })

  it('les préfixes s’arrêtent au « : » : « ex » ne voit ni les sujets ni les actions de « exemple »', async () => {
    const hub = new Hub()
    const vus: string[] = []
    hub.provide('ex', (t) => (vus.push(t), 'fuite'))
    hub.onAction('ex', 'stop', async () => 'fuite')
    hub.provide('ex:', (t) => `ex ${t}`)
    const a = new FakeSocket()
    hub.attach(a, 'alex')
    a.client({ t: 'sub', topic: 'exemple:secret' })
    a.client({ t: 'act', id: 1, topic: 'exemple', action: 'stop' })
    a.client({ t: 'sub', topic: 'ex:x' })
    await tick()
    expect(vus).toEqual([])
    expect(a.msgs('exemple:secret')).toEqual([])
    expect(a.sent.find((m) => m.t === 'res')).toEqual({ t: 'res', id: 1, ok: false, error: 'action inconnue' })
    expect(a.msgs('ex:x')[0].data).toBe('ex ex:x')
    expect(hub.watched('ex')).toBe(1)
    expect(hub.watched('exemple')).toBe(1)
    expect(hub.watched('exe')).toBe(0)
  })
})
