import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestContext, tick, type TestContext } from '../../../../server/src/testing.ts'
import { register } from '../index.ts'
import { Envoyeur, idAppareil, nomAppareil, type Sender } from '../envoyeur.ts'

// web-push simulé : on n'envoie jamais rien sur le vrai réseau.
const faux = vi.hoisted(() => ({
  envois: [] as Array<{ endpoint: string; payload: any; options: any }>,
  reponse: (_endpoint: string): Promise<unknown> => Promise.resolve({ statusCode: 201 }),
}))
vi.mock('web-push', async (importOriginal) => {
  const real = ((await importOriginal()) as any).default
  return {
    default: {
      ...real,
      sendNotification: (sub: { endpoint: string }, payload: string, options: unknown) => {
        faux.envois.push({ endpoint: sub.endpoint, payload: JSON.parse(payload), options })
        return faux.reponse(sub.endpoint)
      },
    },
  }
})

const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' }
const sub = (n: number, host = 'web.push.apple.com') => ({ endpoint: `https://${host}/abc${n}`, keys: KEYS })
const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'

beforeEach(() => {
  faux.envois.length = 0
  faux.reponse = () => Promise.resolve({ statusCode: 201 })
})

describe('Envoyeur (clés VAPID, abonnements, envoi)', () => {
  let t: TestContext
  afterEach(() => t?.close())
  const dir = () => (t = makeTestContext('notifications')).ctx.dataDir

  it('génère les clés VAPID au premier démarrage et les garde (0600)', () => {
    const d = dir()
    const a = new Envoyeur(d, 'https://orbite.invalid', vi.fn())
    expect(a.publicKey()).toMatch(/^[A-Za-z0-9_-]{80,}$/)
    expect(statSync(join(d, 'vapid.json')).mode & 0o777).toBe(0o600)
    const b = new Envoyeur(d, 'https://orbite.invalid', vi.fn())
    expect(b.publicKey()).toBe(a.publicKey())
  })

  it('refuse un abonnement invalide ou vers un service push inconnu', () => {
    const e = new Envoyeur(dir(), 'https://orbite.invalid', vi.fn())
    expect(() => e.subscribe({ endpoint: 'http://web.push.apple.com/x', keys: KEYS })).toThrow(/invalide/)
    expect(() => e.subscribe({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: '', auth: '' } })).toThrow(/invalide/)
    expect(() => e.subscribe({ endpoint: 'https://exemple.com/x', keys: KEYS })).toThrow(/Service push inconnu/)
    expect(() => e.subscribe(null as any)).toThrow(/invalide/)
    for (const host of ['web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com', 'wns2-bl2p.notify.windows.com']) {
      expect(() => e.subscribe(sub(1, host))).not.toThrow()
    }
  })

  it('garde les abonnements sur disque, sans doublon, et oublie par id', () => {
    const d = dir()
    const e = new Envoyeur(d, 'https://orbite.invalid', vi.fn())
    const a = e.subscribe(sub(1), { label: 'iPhone', user: 'alex' })
    e.subscribe(sub(1), { label: 'iPhone', user: 'alex' })
    e.subscribe(sub(2), { label: 'Mac' })
    expect(a.id).toBe(idAppareil(sub(1).endpoint))
    expect(statSync(join(d, 'abonnements.json')).mode & 0o777).toBe(0o600)
    const e2 = new Envoyeur(d, 'https://orbite.invalid', vi.fn())
    expect(e2.appareils().map((x) => x.label)).toEqual(['iPhone', 'Mac'])
    // La vue publique ne montre jamais l'adresse d'envoi ni les clés.
    expect(JSON.stringify(e2.appareils())).not.toContain('abc1')
    expect(e2.forget(a.id)).toBe(true)
    expect(e2.forget('inconnu')).toBe(false)
    expect(e2.appareils().map((x) => x.label)).toEqual(['Mac'])
  })

  it('envoie à tous les appareils et nettoie les abonnements expirés (404/410)', async () => {
    const sender: Sender = vi.fn(async (s) => {
      if (s.endpoint.endsWith('abc2')) throw Object.assign(new Error('Gone'), { statusCode: 410 })
      if (s.endpoint.endsWith('abc3')) throw Object.assign(new Error('Not Found'), { statusCode: 404 })
      if (s.endpoint.endsWith('abc4')) throw Object.assign(new Error('Boom'), { statusCode: 500 })
      return {}
    })
    const e = new Envoyeur(dir(), 'mailto:x@orbite.invalid', sender)
    for (const n of [1, 2, 3, 4]) e.subscribe(sub(n))
    const r = await e.send({ title: 'Allo', body: 'Corps', href: '#/', tag: 't1' })
    expect(r).toMatchObject({ sent: 1, removed: 2, failed: 1 })
    expect(sender).toHaveBeenCalledTimes(4)
    const [, payload, options] = (sender as any).mock.calls[0]
    expect(JSON.parse(payload)).toEqual({ title: 'Allo', body: 'Corps', href: '#/', tag: 't1' })
    expect(options).toMatchObject({ TTL: expect.any(Number), urgency: 'high', vapidDetails: { subject: 'mailto:x@orbite.invalid' } })
    expect(options.vapidDetails.publicKey).toBe(e.publicKey())
    expect(e.appareils()).toHaveLength(2)
    expect(e.appareils().find((a) => a.id === idAppareil(sub(4).endpoint))?.lastError).toMatch(/500/)
  })

  it('retire sans envoyer un abonnement dont la date d’expiration est passée', async () => {
    let now = 1_000_000
    const sender = vi.fn(async () => ({}))
    const e = new Envoyeur(dir(), 'https://orbite.invalid', sender, { now: () => now })
    e.subscribe({ ...sub(1), expirationTime: now + 10 })
    now += 20
    expect(await e.send({ title: 'a', body: 'b' })).toMatchObject({ sent: 0, removed: 1 })
    expect(sender).not.toHaveBeenCalled()
  })

  it('dédoublonne par tag : le même contenu sous le même tag ne repart pas avant le délai', async () => {
    let now = 0
    const sender = vi.fn(async () => ({}))
    const e = new Envoyeur(dir(), 'https://orbite.invalid', sender, { now: () => now, dedupeMs: 60_000 })
    e.subscribe(sub(1))
    expect((await e.send({ title: 'Docker', body: 'immich tombé', tag: 'docker:immich' })).sent).toBe(1)
    now += 1000
    expect(await e.send({ title: 'Docker', body: 'immich tombé', tag: 'docker:immich' })).toMatchObject({ sent: 0, skipped: true })
    // Contenu différent, même tag : il part (et remplace l'ancienne sur l'appareil).
    expect((await e.send({ title: 'Docker', body: 'immich relancé', tag: 'docker:immich' })).sent).toBe(1)
    now += 61_000
    expect((await e.send({ title: 'Docker', body: 'immich relancé', tag: 'docker:immich' })).sent).toBe(1)
    // Sans tag : deux fois le même texte dans la même seconde ne sonne qu'une fois.
    expect((await e.send({ title: 'A', body: 'B' })).sent).toBe(1)
    expect((await e.send({ title: 'A', body: 'B' })).skipped).toBe(true)
    expect(sender).toHaveBeenCalledTimes(4)
    // force (le bouton « Envoyer un test ») passe toujours.
    expect((await e.send({ title: 'A', body: 'B' }, { force: true })).sent).toBe(1)
  })

  it('peut viser un seul appareil', async () => {
    const sender = vi.fn(async () => ({}))
    const e = new Envoyeur(dir(), 'https://orbite.invalid', sender)
    e.subscribe(sub(1))
    const b = e.subscribe(sub(2))
    expect((await e.send({ title: 'a', body: 'b' }, { only: b.id })).sent).toBe(1)
    expect((sender.mock.calls[0] as any[])[0].endpoint).toBe(sub(2).endpoint)
  })

  it('tient un journal des dernières notifications', async () => {
    const e = new Envoyeur(dir(), 'https://orbite.invalid', vi.fn(async () => ({})), { now: () => 42 })
    e.subscribe(sub(1))
    for (let i = 0; i < 40; i++) await e.send({ title: `n${i}`, body: 'x', tag: `t${i}` })
    const j = e.journal()
    expect(j).toHaveLength(30)
    expect(j[0]).toMatchObject({ title: 'n39', body: 'x', at: 42, sent: 1 })
  })
})

describe('nomAppareil', () => {
  it('reconnaît les appareils courants', () => {
    expect(nomAppareil(UA_IPHONE)).toBe('iPhone')
    expect(nomAppareil('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15')).toBe('Mac')
    expect(nomAppareil('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe('iPad')
    expect(nomAppareil('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe('Android')
    expect(nomAppareil(undefined)).toBe('Appareil')
  })
})

describe('bloc notifications (serveur)', () => {
  let t: TestContext
  afterEach(() => t?.close())

  const start = async (blocConfig = {}) => {
    t = makeTestContext('notifications', { blocConfig })
    await register(t.ctx)
    return t
  }
  const subscribe = (body: unknown, ua = UA_IPHONE) =>
    t.app.inject({ method: 'POST', url: '/api/b/notifications/subscribe', payload: body as any, headers: { 'user-agent': ua } })

  it('donne la clé publique et enregistre un abonnement', async () => {
    await start()
    const key = (await t.app.inject({ url: '/api/b/notifications/key' })).json().key
    expect(key).toMatch(/^[A-Za-z0-9_-]{80,}$/)
    const r = await subscribe({ subscription: sub(1) })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toEqual({ id: idAppareil(sub(1).endpoint), label: 'iPhone' })
    expect((await subscribe({ subscription: { endpoint: 'https://evil.example/x', keys: KEYS } })).statusCode).toBe(400)
    const c = t.client()
    c.sub('notifications:etat')
    await tick(5)
    expect(c.value('notifications:etat')).toMatchObject({ appareils: [{ id: idAppareil(sub(1).endpoint), label: 'iPhone' }], journal: [] })
    // L'ancien format (l'abonnement tout seul) marche aussi.
    expect((await subscribe(sub(2), 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).json().label).toBe('Mac')
    await tick(5)
    expect(c.value('notifications:etat').appareils).toHaveLength(2)
  })

  it('envoie chaque « notify » du cœur en Web Push (web-push simulé)', async () => {
    await start()
    await subscribe({ subscription: sub(1) })
    t.ctx.notify({ title: 'Docker', body: 'immich est tombé', href: '#/s/docker/immich', tag: 'docker:immich' })
    await tick(10)
    expect(faux.envois).toEqual([
      { endpoint: sub(1).endpoint, payload: { title: 'Docker', body: 'immich est tombé', href: '#/s/docker/immich', tag: 'docker:immich' }, options: expect.any(Object) },
    ])
    // Même tag, même contenu : dédoublonné.
    t.ctx.notify({ title: 'Docker', body: 'immich est tombé', href: '#/s/docker/immich', tag: 'docker:immich' })
    await tick(10)
    expect(faux.envois).toHaveLength(1)
  })

  it('nettoie un appareil expiré quand le service push répond 410', async () => {
    await start()
    await subscribe({ subscription: sub(1) })
    faux.reponse = () => Promise.reject(Object.assign(new Error('Gone'), { statusCode: 410 }))
    const c = t.client()
    c.sub('notifications:etat')
    t.ctx.notify({ title: 'a', body: 'b' })
    await tick(20)
    expect(c.value('notifications:etat').appareils).toEqual([])
  })

  it('« Envoyer un test » : à tous, ou seulement à cet appareil ; erreur claire sans appareil', async () => {
    await start()
    const c = t.client()
    await expect(c.act('notifications', 'test')).rejects.toThrow(/Aucun appareil/)
    await subscribe({ subscription: sub(1) })
    const b = (await subscribe({ subscription: sub(2) })).json()
    expect(await c.act('notifications', 'test')).toMatchObject({ sent: 2 })
    expect(await c.act('notifications', 'test')).toMatchObject({ sent: 2 }) // jamais dédoublonné
    faux.envois.length = 0
    expect(await c.act('notifications', 'test', { id: b.id })).toMatchObject({ sent: 1 })
    expect(faux.envois[0].endpoint).toBe(sub(2).endpoint)
    expect(faux.envois[0].payload).toMatchObject({ title: 'Orbite', href: '#/' })
    await expect(c.act('notifications', 'test', { id: 'inconnu' })).rejects.toThrow(/Cet appareil n’est pas abonné/)
  })

  it('oublie un appareil (action) et se désabonne (HTTP)', async () => {
    await start()
    const a = (await subscribe({ subscription: sub(1) })).json()
    await subscribe({ subscription: sub(2) })
    const c = t.client()
    c.sub('notifications:etat')
    expect(await c.act('notifications', 'oublier', { id: a.id })).toBe(true)
    await expect(c.act('notifications', 'oublier', { id: a.id })).rejects.toThrow(/introuvable/)
    const r = await t.app.inject({ method: 'POST', url: '/api/b/notifications/unsubscribe', payload: { endpoint: sub(2).endpoint } })
    expect(r.statusCode).toBe(204)
    await tick(5)
    expect(c.value('notifications:etat').appareils).toEqual([])
  })

  it('reste dans le contrat : ne lit pas le hub interne du cœur (app.orbite) et ne fabrique pas de « notify » pour « À toi »', async () => {
    t = makeTestContext('notifications')
    // Même si le cœur décore app.orbite, le bloc n'y touche pas : « À toi » → 'notify' est le travail du cœur.
    const hub = { attach: vi.fn() }
    t.app.decorate('orbite', { hub } as any)
    await register(t.ctx)
    await subscribe({ subscription: sub(1) })
    t.ctx.atoi.set('x', { title: 'claude-crm attend ta réponse', detail: 'Permission : Bash', severity: 'ask' })
    await tick(10)
    expect(hub.attach).not.toHaveBeenCalled()
    expect(t.notices).toEqual([])
    expect(faux.envois).toEqual([])
    expect(t.hub.watched('core:atoi')).toBe(0)
  })

  it('l’état publié ne parle plus d’une veille « À toi » propre au bloc', async () => {
    await start()
    const c = t.client()
    c.sub('notifications:etat')
    await tick(5)
    expect(Object.keys(c.value('notifications:etat') as object).sort()).toEqual(['appareils', 'journal'])
  })

  it('cesse d’écouter « notify » à la fermeture', async () => {
    await start()
    const before = t.ctx.events.listenerCount('notify')
    await t.app.close()
    expect(t.ctx.events.listenerCount('notify')).toBe(before - 1)
  })

  it('garde ses fichiers dans dataDir', async () => {
    await start()
    await subscribe({ subscription: sub(1) })
    expect(JSON.parse(readFileSync(join(t.ctx.dataDir, 'abonnements.json'), 'utf8'))[0].endpoint).toBe(sub(1).endpoint)
    expect(existsSync(join(t.ctx.dataDir, 'vapid.json'))).toBe(true)
  })
})
